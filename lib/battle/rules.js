// 탐지 룰 언어: 파서, 실행기(연산 수 측정), 채점기
// 룰 묶음 = 룰 여러 개를 "---" 줄로 나눈 텍스트. 룰 하나는 "키: 값" 줄의 모음 (Sigma에서 착안한 간단한 형식)
//
//   title: 관리자 로그인 무차별 대입
//   source: web
//   where: method = "POST" and uri startswith "/admin/login"      ← 줄 안의 and
//   where: status in [401, 403] or status >= 500                   ← 줄 안의 or (줄끼리는 and)
//   where: not src_ip startswith "10."
//   threshold: count >= 3 and distinct status >= 1 by src_ip within 60s
//   level: high
//
// 임계치 집계: count, distinct 필드, sum 숫자필드. 여러 개를 and로 묶을 수 있다.
// 정규식은 일부러 지원하지 않는다(ReDoS 방지). 문자열 비교는 대소문자 무시.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SOURCES = ['fw', 'auth', 'ids', 'web', 'waf', 'any'];
  const FIELDS = ['src', 'hour', 'host', 'process', 'msg', 'user', 'result', 'cmdline', 'sig', 'classification', 'priority', 'proto',
    'src_ip', 'src_port', 'dst_ip', 'dst_port', 'action', 'rule', 'dir', 'method', 'uri', 'status', 'bytes', 'ua', 'type', 'pps'];
  const NUMERIC = new Set(['hour', 'priority', 'src_port', 'dst_port', 'status', 'bytes', 'pps']);
  const OPS = ['contains_any', 'startswith', 'endswith', 'contains', '>=', '<=', '!=', 'in', '=', '>', '<'];
  const LIMITS = { rules: 12, conds: 12, list: 50, str: 200, window: 86400, text: 20000 };

  // 따옴표·대괄호 밖의 " and " / " or " 로 나눈다
  function splitTop(s, word) {
    const out = [];
    let depth = 0, q = false, start = 0;
    const re = new RegExp(`^\\s+${word}\\s+`, 'i');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '"' && s[i - 1] !== '\\') q = !q;
      else if (!q && c === '[') depth++;
      else if (!q && c === ']') depth--;
      else if (!q && depth === 0 && /\s/.test(c)) {
        const m = re.exec(s.slice(i));
        if (m) { out.push(s.slice(start, i)); i += m[0].length - 1; start = i + 1; }
      }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
  }

  function parseValue(s) {
    s = s.trim();
    if (!/^(".*"|\[.*\]|-?\d+(\.\d+)?)$/.test(s)) return { error: '값은 "문자열", 숫자, ["목록"] 중 하나' };
    let v;
    try { v = JSON.parse(s); } catch (e) { return { error: '값 형식 오류: ' + e.message }; }
    if (Array.isArray(v)) {
      if (!v.length || v.length > LIMITS.list) return { error: `목록은 1~${LIMITS.list}개` };
      if (!v.every((x) => typeof x === 'string' || typeof x === 'number')) return { error: '목록에는 문자열·숫자만' };
    }
    if (typeof v === 'string' && v.length > LIMITS.str) return { error: `문자열은 ${LIMITS.str}자 이하` };
    return { value: v };
  }

  function parseCond(s) {
    let neg = false;
    s = s.trim();
    if (/^not\s+/i.test(s)) { neg = true; s = s.replace(/^not\s+/i, ''); }
    const m = /^(len\(\s*(\w+)\s*\)|\w+)\s*/.exec(s);
    if (!m) return { error: '조건 형식: [not] 필드 연산자 값' };
    const isLen = !!m[2];
    const field = isLen ? m[2] : m[1];
    if (!FIELDS.includes(field)) return { error: `모르는 필드 ${field}` };
    const rest = s.slice(m[0].length);
    const op = OPS.find((o) => rest.startsWith(o) && /^[\s"[\d-]/.test(rest.slice(o.length) || ' '));
    if (!op) return { error: `연산자는 ${OPS.join(' ')} 중 하나` };
    const pv = parseValue(rest.slice(op.length));
    if (pv.error) return pv;
    const v = pv.value;
    const numeric = isLen || NUMERIC.has(field);
    const listOp = op === 'in' || op === 'contains_any';
    if (listOp !== Array.isArray(v)) return { error: `${op}에는 ${listOp ? '목록' : '목록이 아닌 값'}을 씁니다` };
    if (['>', '>=', '<', '<='].includes(op) && (!numeric || typeof v !== 'number')) return { error: `크기 비교는 숫자 필드(${[...NUMERIC].join(', ')}, len(…))와 숫자만` };
    if (['contains', 'startswith', 'endswith', 'contains_any'].includes(op) && numeric) return { error: `${op}는 문자열 필드에만` };
    return { cond: { neg, field, len: isLen, op, value: v } };
  }

  // where 한 줄 → [[조건 and 조건] or [조건]] (OR 묶음의 목록)
  function parseWhere(s) {
    const anyOf = [];
    for (const part of splitTop(s, 'or')) {
      const all = [];
      for (const c of splitTop(part, 'and')) { const r = parseCond(c); if (r.error) return r; all.push(r.cond); }
      anyOf.push(all);
    }
    return { where: anyOf };
  }

  function parseThreshold(s) {
    const m = /^(.+?)\s+by\s+([\w,\s]+?)\s+within\s+(\d+)\s*s$/i.exec(s.trim());
    if (!m) return { error: '형식: 집계 >= N [and 집계 >= N] by 필드[,필드] within 초s (집계: count, distinct 필드, sum 숫자필드)' };
    const aggs = [];
    for (const a of splitTop(m[1], 'and')) {
      const x = /^(count|distinct\s+(\w+)|sum\s+(\w+))\s*>=\s*(\d+)$/i.exec(a);
      if (!x) return { error: `집계 "${a}" 형식 오류` };
      const kind = x[2] ? 'distinct' : x[3] ? 'sum' : 'count';
      const field = x[2] || x[3] || null;
      if (field && !FIELDS.includes(field)) return { error: `모르는 필드 ${field}` };
      if (kind === 'sum' && !NUMERIC.has(field)) return { error: 'sum은 숫자 필드에만' };
      const n = Number(x[4]);
      if (n < 1 || n > 10000000) return { error: '기준값은 1~10000000' };
      aggs.push({ kind, field, n });
    }
    const by = m[2].split(',').map((x) => x.trim()).filter(Boolean);
    for (const f of by) if (!FIELDS.includes(f)) return { error: `모르는 필드 ${f}` };
    const win = Number(m[3]);
    if (win < 1 || win > LIMITS.window) return { error: `시간 창은 1~${LIMITS.window}초` };
    return { threshold: { aggs, by, window: win } };
  }

  function parse(text) {
    const errors = [], rules = [];
    text = String(text || '');
    if (text.length > LIMITS.text) return { rules, errors: [{ rule: 0, line: 0, msg: `룰 묶음은 ${LIMITS.text}자 이하` }] };
    let cur = null, idx = 0;
    const flush = () => {
      if (!cur) return;
      const e = (msg) => errors.push({ rule: cur.no, line: cur.start, msg });
      if (!cur.title) e('title이 없습니다');
      if (!cur.source) e('source가 없습니다');
      if (!cur.where.length && !cur.threshold) e('where 또는 threshold가 하나는 있어야 합니다');
      rules.push(cur); cur = null;
    };
    text.split(/\r?\n/).forEach((raw, i) => {
      const ln = i + 1, s = raw.trim();
      if (/^---+$/.test(s)) { flush(); return; }
      if (!s || s.startsWith('#')) return;
      if (!cur) cur = { no: ++idx, start: ln, title: '', source: '', where: [], threshold: null, level: 'medium', nconds: 0 };
      const m = /^(\w+)\s*:\s*(.*)$/.exec(s);
      const e = (msg) => errors.push({ rule: cur.no, line: ln, msg });
      if (!m) return e('"키: 값" 형식이 아닙니다');
      const [, key, val] = m;
      if (key === 'title') cur.title = val.slice(0, 80);
      else if (key === 'source') { if (!SOURCES.includes(val)) e(`source는 ${SOURCES.join(', ')} 중 하나`); else cur.source = val; }
      else if (key === 'where') {
        const w = parseWhere(val);
        if (w.error) return e(w.error);
        cur.nconds += w.where.reduce((a, g) => a + g.length, 0);
        if (cur.nconds > LIMITS.conds) return e(`조건은 룰마다 ${LIMITS.conds}개까지`);
        cur.where.push(w.where);
      } else if (key === 'threshold') { if (cur.threshold) return e('threshold는 하나만'); const t = parseThreshold(val); if (t.error) e(t.error); else cur.threshold = t.threshold; }
      else if (key === 'level') { if (!['low', 'medium', 'high'].includes(val)) e('level은 low, medium, high'); else cur.level = val; }
      else e(`모르는 키 ${key} (title, source, where, threshold, level)`);
    });
    flush();
    if (rules.length > LIMITS.rules) errors.push({ rule: 0, line: 0, msg: `룰은 ${LIMITS.rules}개까지` });
    if (!rules.length) errors.push({ rule: 0, line: 0, msg: '룰이 없습니다' });
    return { rules, errors };
  }

  // ── 실행 ──────────────────────────────────────────────
  const fieldOf = (e, f) => (f === 'hour' ? Number(e.ts.slice(11, 13)) : e[f]);
  function test(c, e) {
    const x = fieldOf(e, c.field);
    let ok;
    if (x === undefined || x === null) ok = false;
    else if (c.len || typeof x === 'number') {
      const n = c.len ? String(x).length : x, v = c.value;
      ok = c.op === '=' ? n === Number(v) : c.op === '!=' ? n !== Number(v) : c.op === '>' ? n > v : c.op === '>=' ? n >= v : c.op === '<' ? n < v : c.op === '<=' ? n <= v : c.op === 'in' ? v.map(Number).includes(n) : false;
    } else {
      const s = String(x).toLowerCase(), lv = (v) => String(v).toLowerCase();
      switch (c.op) {
        case '=': ok = s === lv(c.value); break;
        case '!=': ok = s !== lv(c.value); break;
        case 'contains': ok = s.includes(lv(c.value)); break;
        case 'startswith': ok = s.startsWith(lv(c.value)); break;
        case 'endswith': ok = s.endsWith(lv(c.value)); break;
        case 'in': ok = c.value.some((v) => s === lv(v)); break;
        case 'contains_any': ok = c.value.some((v) => s.includes(lv(v))); break;
        default: ok = false;
      }
    }
    return c.neg ? !ok : ok;
  }

  // 룰 하나 실행 → 경보 목록. cost.ops에 연산 수(조건 평가 + 집계 계산)를 더한다 — 실행 시간 대용
  function runRule(rule, events, cost) {
    const hits = [];
    for (const e of events) {
      cost.ops++;
      if (rule.source !== 'any' && e.src !== rule.source) continue;
      let ok = true;
      for (const line of rule.where) {
        let any = false;
        for (const all of line) {
          let a = true;
          for (const c of all) { cost.ops++; if (!test(c, e)) { a = false; break; } }
          if (a) { any = true; break; }
        }
        if (!any) { ok = false; break; }
      }
      if (ok) hits.push(e);
    }
    if (!rule.threshold) return hits.map((e) => ({ rule: rule.no, title: rule.title, level: rule.level, eventIds: [e.id] }));
    const th = rule.threshold, W = th.window * 1000;
    const groups = new Map();
    for (const e of hits) { const k = th.by.map((f) => String(fieldOf(e, f))).join('\u0001'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    const out = [];
    for (const list of groups.values()) {
      const ts = list.map((e) => Date.parse(e.ts));
      let i = 0;
      while (i < list.length) {
        let j = i;
        while (j + 1 < list.length && ts[j + 1] - ts[i] <= W) j++;
        const win = list.slice(i, j + 1);
        cost.ops += win.length * th.aggs.length;
        const pass = th.aggs.every((a) => (a.kind === 'count' ? win.length : a.kind === 'distinct' ? new Set(win.map((e) => String(fieldOf(e, a.field)))).size : win.reduce((s, e) => s + (Number(fieldOf(e, a.field)) || 0), 0)) >= a.n);
        if (pass) { out.push({ rule: rule.no, title: rule.title, level: rule.level, eventIds: win.map((e) => e.id) }); i = j + 1; }
        else i++;
      }
    }
    return out;
  }
  function run(rules, events) {
    const cost = { ops: 0 };
    const sorted = events.slice().sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id));
    const alerts = rules.flatMap((r) => runRule(r, sorted, cost));
    return { alerts, ops: cost.ops };
  }

  // ── 채점: 점수 = 정탐 × 1 − 오탐 × 2 − 미탐 × 1 − 실행 시간 가중치 ─────
  // 정탐·미탐은 공격 사례 단위, 오탐은 경보 단위. 경보의 사건 중 절반 이상이 공격이면 정탐 경보.
  const SCORING = { tp: 1, fp: 2, fn: 1, purity: 0.5, opsPerPoint: 1000 };
  function score(rules, corpus, releasedIds) {
    const rel = releasedIds ? new Set(releasedIds) : null;
    const events = rel ? corpus.events.filter((e) => rel.has(e.id)) : corpus.events;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const { alerts, ops } = run(rules, events);
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    const labels = corpus.labels;
    const live = corpus.incidents.filter((i) => !rel || i.eventIds.some((id) => rel.has(id)));
    const detected = new Set();
    const perRule = rules.map((r) => ({ no: r.no, title: r.title, alerts: 0, tp: 0, fp: 0, incidents: new Set() }));
    const fpAlerts = [];
    let fp = 0;
    for (const a of alerts) {
      const atk = a.eventIds.filter((id) => labels[id]);
      const pr = perRule[a.rule - 1];
      pr.alerts++;
      if (atk.length / a.eventIds.length >= SCORING.purity) { pr.tp++; for (const id of atk) { detected.add(labels[id]); pr.incidents.add(labels[id]); } }
      else { fp++; pr.fp++; fpAlerts.push(a); }
    }
    const tp = live.filter((i) => detected.has(i.id)).length;
    const fn = live.length - tp;
    const runtime = Math.round(ops / SCORING.opsPerPoint * 10) / 10;
    return {
      score: Math.round((tp * SCORING.tp - fp * SCORING.fp - fn * SCORING.fn - runtime) * 10) / 10,
      tp, fp, fn, runtime, ops, ms: Math.round(ms * 100) / 100, alerts: alerts.length, released: events.length, incidents: live.length,
      perRule: perRule.map((r) => ({ no: r.no, title: r.title, alerts: r.alerts, tp: r.tp, fp: r.fp, incidents: r.incidents.size })),
      missed: live.filter((i) => !detected.has(i.id)).map((i) => i.id),
      fpSamples: fpAlerts.slice(0, 5).map((a) => ({ rule: a.rule, title: a.title, eventIds: a.eventIds.slice(0, 3), size: a.eventIds.length }))
    };
  }

  return { parse, run, runRule, score, test, splitTop, FIELDS, NUMERIC, SOURCES, OPS, LIMITS, SCORING };
});
