// 15장 탐지 룰 배틀: 트래픽 재생기, 참가자별 룰 제출(버전·시각 기록)과 즉시 재채점, 실시간 점수판, 학기 대시보드
// 13·14장과 같은 db에 db.battle 로 붙는다. 저장 방식과 HTTP를 모르는 순수 로직.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules'));
  else root.Battle = factory(root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Rules) {
  'use strict';
  const SUBMIT_GAP = 5000; // 참가자당 제출 간격 5초 [임의]
  function httpErr(status, message, extra) { const e = new Error(message); e.status = status; if (extra) e.extra = extra; return e; }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function createBattle(opts) {
    const now = opts.now || (() => Date.now());
    const corpus = opts.corpus;
    const byId = {};
    for (const e of corpus.events) byId[e.id] = e;
    const incMeta = {};
    for (const i of corpus.incidents) incMeta[i.id] = i;
    const orderCache = {};
    const parsedCache = new Map();

    function ensure(db) {
      if (!db.battle) db.battle = { replay: { status: 'idle', seed: 15, durationMs: 30 * 60000, elapsedMs: 0, runningSince: null, startedAt: null }, subs: {} };
      return db.battle;
    }
    // 재생 순서: seed로 섞은 이벤트 순서 (무작위지만 다시 만들 수 있다)
    function order(seed) {
      if (!orderCache[seed]) {
        const r = rng(seed), a = corpus.events.map((e) => e.id);
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        orderCache[seed] = a;
      }
      return orderCache[seed];
    }
    function elapsed(rp) { return rp.elapsedMs + (rp.status === 'running' && rp.runningSince ? now() - rp.runningSince : 0); }
    function tick(db) {
      const rp = ensure(db).replay;
      if (rp.status === 'running' && elapsed(rp) >= rp.durationMs) { rp.elapsedMs = rp.durationMs; rp.runningSince = null; rp.status = 'ended'; }
      return rp;
    }
    function releasedCount(db) {
      const rp = tick(db), n = corpus.events.length;
      if (rp.status === 'idle') return 0;
      if (rp.status === 'ended') return n;
      return Math.min(n, Math.floor(n * elapsed(rp) / rp.durationMs));
    }
    function releasedIds(db) { return order(ensure(db).replay.seed).slice(0, releasedCount(db)); }
    function state(db) {
      const rp = tick(db);
      return { status: rp.status, seed: rp.seed, durationMs: rp.durationMs, elapsedMs: Math.min(rp.durationMs, elapsed(rp)), startedAt: rp.startedAt, released: releasedCount(db), total: corpus.events.length, policy: corpus.policy, now: now() };
    }
    // 참가자에게 보이는 이벤트: 원본 줄과 정규화 필드 (출처·라벨 없음)
    const view = (e) => { const o = {}; for (const k of Object.keys(e)) if (k !== 'origin') o[k] = e[k]; return o; };
    function feed(db, after, limit) {
      const ids = releasedIds(db);
      const from = Math.max(0, Math.min(ids.length, Number(after) || 0));
      const lim = Math.min(200, Number(limit) || 50);
      return { from, to: Math.min(ids.length, from + lim), total: ids.length, events: ids.slice(from, from + lim).map((id) => view(byId[id])) };
    }

    // ── 참가자 제출 ───────────────────────────────────
    function parsed(text) {
      if (!parsedCache.has(text)) { const p = Rules.parse(text); parsedCache.set(text, p); if (parsedCache.size > 500) parsedCache.delete(parsedCache.keys().next().value); }
      return parsedCache.get(text);
    }
    function submit(db, sid, text) {
      const b = ensure(db);
      if (tick(db).status === 'ended') throw httpErr(403, '배틀이 끝났습니다');
      const list = b.subs[sid] || (b.subs[sid] = []);
      const last = list[list.length - 1];
      if (last && now() - last.at < SUBMIT_GAP) throw httpErr(429, `${Math.ceil((SUBMIT_GAP - (now() - last.at)) / 1000)}초 뒤에 다시 제출하세요`);
      text = String(text || '');
      const p = parsed(text);
      if (p.errors.length) throw httpErr(400, '룰에 오류가 있습니다', { errors: p.errors });
      list.push({ version: list.length + 1, at: now(), text, rules: p.rules.length });
      return mine(db, sid);
    }
    function scoreOf(db, text, ids) { return Rules.score(parsed(text).rules, corpus, ids); }
    function mine(db, sid) {
      const list = ensure(db).subs[sid] || [];
      const ids = releasedIds(db);
      const st = state(db);
      const out = { state: st, versions: list.map((v) => { const s = scoreOf(db, v.text, ids); return { version: v.version, at: v.at, rules: v.rules, score: s.score, tp: s.tp, fp: s.fp, fn: s.fn, runtime: s.runtime }; }).reverse() };
      const last = list[list.length - 1];
      if (last) {
        const s = scoreOf(db, last.text, ids);
        out.latest = { version: last.version, at: last.at, text: last.text, result: Object.assign({}, s, { missed: undefined, fpSamples: undefined }) };
        // 배틀이 끝난 뒤에만: 놓친 공격 사례와 오탐 경보 예시
        if (st.status === 'ended') {
          out.latest.review = {
            missed: s.missed.map((id) => ({ id, name: incMeta[id].name, from: incMeta[id].from })),
            fpSamples: s.fpSamples.map((f) => Object.assign({}, f, { events: f.eventIds.map((id) => byId[id].raw) }))
          };
        }
      }
      return out;
    }
    function scoreboard(db) {
      const ids = releasedIds(db);
      const subs = ensure(db).subs;
      const rows = Object.entries(subs).filter(([, l]) => l.length).map(([sid, l]) => {
        const last = l[l.length - 1], s = scoreOf(db, last.text, ids);
        return { sid, version: last.version, at: last.at, score: s.score, tp: s.tp, fp: s.fp, fn: s.fn, runtime: s.runtime, alerts: s.alerts };
      }).sort((a, b) => b.score - a.score || a.at - b.at);
      rows.forEach((r, i) => { r.rank = i + 1; });
      return { state: state(db), incidents: corpus.incidents.length, rows };
    }

    // ── 관리자: 재생 제어 ─────────────────────────────
    function control(db, action, input) {
      const rp = tick(db);
      if (action === 'start') {
        const d = Number((input && input.durationMin) || 30), seed = Math.floor(Number((input && input.seed) || rp.seed || 15));
        if (!(d >= 1 && d <= 600)) throw httpErr(400, '재생 시간은 1~600분');
        Object.assign(rp, { status: 'running', seed, durationMs: d * 60000, elapsedMs: 0, runningSince: now(), startedAt: now() });
      } else if (action === 'pause') { if (rp.status !== 'running') throw httpErr(409, '재생 중이 아닙니다'); rp.elapsedMs = elapsed(rp); rp.runningSince = null; rp.status = 'paused'; }
      else if (action === 'resume') { if (rp.status !== 'paused') throw httpErr(409, '일시 정지 상태가 아닙니다'); rp.runningSince = now(); rp.status = 'running'; }
      else if (action === 'end') { rp.elapsedMs = rp.durationMs; rp.runningSince = null; rp.status = 'ended'; }
      else if (action === 'reset') { Object.assign(rp, { status: 'idle', elapsedMs: 0, runningSince: null, startedAt: null }); ensure(db).subs = {}; }
      else throw httpErr(400, '알 수 없는 동작');
      return state(db);
    }
    function participants(db) {
      const ids = releasedIds(db);
      return Object.entries(ensure(db).subs).map(([sid, l]) => ({ sid, versions: l.map((v) => ({ version: v.version, at: v.at, rules: v.rules, score: scoreOf(db, v.text, ids).score })), text: l.length ? l[l.length - 1].text : '' }));
    }
    function answerKey() {
      return corpus.incidents.map((i) => ({ id: i.id, name: i.name, from: i.from, events: i.eventIds.length, origins: i.eventIds.slice(0, 3).map((id) => byId[id].origin) }));
    }

    // ── 학기 대시보드: 참가자별 오탐 상위 룰 + 14장 문제별 정답률 + 13장 항목별 정답률 ──
    function dashboard(db, ext) {
      const all = corpus.events.map((e) => e.id);
      const fpTop = Object.entries(ensure(db).subs).filter(([, l]) => l.length).map(([sid, l]) => {
        const last = l[l.length - 1], s = scoreOf(db, last.text, all);
        return { sid, version: last.version, score: s.score, fp: s.fp, top: s.perRule.filter((r) => r.fp > 0).sort((a, b) => b.fp - a.fp).slice(0, 3).map((r) => ({ title: r.title, fp: r.fp, tp: r.tp })) };
      }).sort((a, b) => b.fp - a.fp);
      // 반 전체에서 오탐을 많이 낸 룰 제목 (같은 실수 묶어 보기)
      const common = {};
      for (const p of fpTop) for (const r of p.top) { const k = r.title; (common[k] = common[k] || { title: k, fp: 0, people: 0 }); common[k].fp += r.fp; common[k].people++; }
      const ctf = ext && ext.ctf ? ext.ctf.overview(db) : null;
      const teams = ctf ? ctf.teams.length : 0;
      const ctfRows = ctf ? ctf.challenges.map((c) => {
        const reps = db.ctf.reports.filter((r) => r.cid === c.id);
        return { id: c.id, title: c.title, unit: c.unit, chapter: c.chapter, teams, solves: c.solves, solveRate: c.solveRate, reports: reps.length, valid: reps.filter((r) => r.verdict === '유효').length, fixed: reps.filter((r) => r.rechecks.some((k) => k.pass)).length };
      }) : [];
      const units = ext && ext.assessment ? ext.assessment.bank.units.map((u) => {
        const st = ext.assessment.stats(db, u.id);
        return { id: u.id, name: u.name, submissions: st.submissions, items: st.items.map((i) => ({ id: i.id, type: i.type, n: i.n, rate: i.rate, discrimination: i.discrimination })) };
      }) : [];
      return { generatedAt: now(), battle: { state: state(db), participants: fpTop, commonFp: Object.values(common).sort((a, b) => b.fp - a.fp).slice(0, 10) }, ctf: ctfRows, assessment: units };
    }
    function dashboardMarkdown(db, ext, opt) {
      const d = dashboard(db, ext);
      const th = (opt && opt.threshold) || 0.6;
      const pct = (x) => (x == null ? '-' : Math.round(x * 100) + '%');
      const L = [`# 학기 대시보드`, '', `> 생성 ${new Date(d.generatedAt).toISOString().slice(0, 10)} · 13장 종합 점검 + 14장 CTF + 15장 탐지 룰 배틀`, ''];
      L.push('## 1. 탐지 룰 배틀 — 참가자별 오탐 상위 룰', '', '| 학번 | 버전 | 점수 | 오탐 | 오탐 상위 룰 |', '|---|---|---|---|---|');
      for (const p of d.battle.participants) L.push(`| ${p.sid} | v${p.version} | ${p.score} | ${p.fp} | ${p.top.map((r) => `${r.title}(${r.fp})`).join('; ') || '-'} |`);
      if (d.battle.commonFp.length) { L.push('', '반 전체에서 오탐이 많은 룰:', ''); for (const c of d.battle.commonFp) L.push(`- ${c.title} — 오탐 ${c.fp}건, ${c.people}명`); }
      L.push('', '## 2. CTF — 문제별 정답률', '', '| 문제 | 능력단위 | 해결 팀 | 정답률 | 제보 | 유효 | 수정 완료 |', '|---|---|---|---|---|---|---|');
      for (const c of d.ctf) L.push(`| ${c.title} (${c.id}) | ${c.unit} | ${c.solves}/${c.teams} | ${pct(c.solveRate)} | ${c.reports} | ${c.valid} | ${c.fixed} |`);
      L.push('', `## 3. 종합 점검 — 항목별 정답률 (기준 ${pct(th)} 미만 표시)`, '');
      for (const u of d.assessment) {
        L.push(`### ${u.name} (제출 ${u.submissions})`, '', '| 항목 | 유형 | 응답 | 정답률 | 변별도 |', '|---|---|---|---|---|');
        for (const i of u.items) L.push(`| ${i.id}${i.rate != null && i.rate < th ? ' ⚠' : ''} | ${i.type === 'blank' ? '빈칸' : '서술'} | ${i.n} | ${pct(i.rate)} | ${i.discrimination == null ? '-' : i.discrimination.toFixed(2)} |`);
        L.push('');
      }
      return L.join('\n');
    }

    return { ensure, state, feed, submit, mine, scoreboard, control, participants, answerKey, dashboard, dashboardMarkdown, releasedIds, SUBMIT_GAP };
  }
  return { createBattle };
});
