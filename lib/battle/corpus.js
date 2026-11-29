// 재생할 로그 묶음 만들기: 7장(log-correlation) 샘플 로그 5종 + 6장(log_trainer) WAF 시나리오 생성기
// 모든 로그를 공통 필드로 정규화하고, 정답 라벨(공격 사례 ID 또는 정상)을 붙인다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Corpus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── 7장 샘플: 줄 번호별 라벨 (SPEC.md §B3 표와 같다) ─────────────
  const INCIDENTS7 = {
    'C7-FLOOD': { name: '이벤트 페이지 HTTP GET Flood (다수 출발지)', from: '7장' },
    'C7-RECON': { name: '45.30.9.8 포트 스캔', from: '7장' },
    'C7-BRUTE': { name: '45.30.9.8 관리자 로그인 무차별 대입', from: '7장' },
    'C7-TAKEOVER': { name: '45.30.9.8 로그인 성공 후 권한 사용·자료 반출·역접속', from: '7장' },
    'C7-BRUTE2': { name: '45.30.9.15 같은 대역의 후속 대입 시도', from: '7장' },
    'C7-SQLI': { name: '198.51.100.23 게시판 SQL 인젝션 (응답 성공)', from: '7장' }
  };
  const LABELS7 = {
    'fw.log': { 'C7-FLOOD': [9, 13], 'C7-RECON': [14, 17], 'C7-TAKEOVER': [18, 18], 'C7-SQLI': [19, 19] }, // 1~8 사내 점검 스캐너(정상), 20 단발 차단(정상)
    'auth.log': { 'C7-BRUTE': [1, 4], 'C7-TAKEOVER': [5, 6] },
    'ids.log': { 'C7-RECON': [1, 1], 'C7-BRUTE': [2, 2], 'C7-SQLI': [3, 4] },
    'access.log': { 'C7-FLOOD': [1, 6], 'C7-BRUTE': [7, 11], 'C7-TAKEOVER': [12, 14], 'C7-BRUTE2': [15, 17], 'C7-SQLI': [18, 19] },
    'waf.log': { 'C7-FLOOD': [1, 5], 'C7-BRUTE': [6, 8] }
  };
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const p2 = (n) => String(n).padStart(2, '0');
  const kst = (y, mo, d, h, mi, s) => `${y}-${p2(mo)}-${p2(d)}T${p2(h)}:${p2(mi)}:${p2(s)}+09:00`;
  const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  const hostPort = (s) => { const i = s.lastIndexOf(':'); return [s.slice(0, i), Number(s.slice(i + 1))]; };

  const PARSE = {
    'fw.log': (l) => {
      const ts = l.split(' ')[0];
      const kv = Object.fromEntries((l.match(/(\w+)=(\S+)/g) || []).map((x) => x.split('=')));
      return { src: 'fw', ts, action: kv.action, proto: kv.proto, src_ip: kv.src, src_port: Number(kv.sport), dst_ip: kv.dst, dst_port: Number(kv.dport), rule: kv.rule, dir: kv.dir };
    },
    'auth.log': (l) => {
      const m = /^(\w{3})\s+(\d+) (\d\d):(\d\d):(\d\d) (\S+) (\w+)(?:\[\d+\])?:\s+(.*)$/.exec(l);
      const e = { src: 'auth', ts: kst(2026, MON[m[1]], +m[2], +m[3], +m[4], +m[5]), host: m[6], process: m[7], msg: m[8] };
      let x;
      if ((x = /^Failed password for (?:invalid user )?(\S+) from (\S+) port (\d+)/.exec(m[8]))) Object.assign(e, { result: 'failure', user: x[1], src_ip: x[2], src_port: Number(x[3]) });
      else if ((x = /^Accepted \w+ for (\S+) from (\S+) port (\d+)/.exec(m[8]))) Object.assign(e, { result: 'success', user: x[1], src_ip: x[2], src_port: Number(x[3]) });
      else if ((x = /^(\S+) : .*COMMAND=(.*)$/.exec(m[8]))) Object.assign(e, { user: x[1], cmdline: x[2] });
      return e;
    },
    'ids.log': (l) => {
      const m = /^(\d\d)\/(\d\d)\/(\d\d)-(\d\d):(\d\d):(\d\d)\.\d+\s+\[\*\*\] \[[\d:]+\] (.+?) \[\*\*\] \[Classification: ([^\]]+)\] \[Priority: (\d)\] \{(\w+)\} (\S+) -> (\S+)$/.exec(l);
      const [si, sp] = hostPort(m[11]), [di, dp] = hostPort(m[12]);
      return { src: 'ids', ts: kst(2000 + +m[3], +m[1], +m[2], +m[4], +m[5], +m[6]), sig: m[7], classification: m[8], priority: Number(m[9]), proto: m[10], src_ip: si, src_port: sp, dst_ip: di, dst_port: dp };
    },
    'access.log': (l) => {
      const m = /^(\S+) (\S+) - - \[(\d\d)\/(\w{3})\/(\d{4}):(\d\d):(\d\d):(\d\d) [^\]]+\] "(\w+) (\S+) [^"]*" (\d{3}) (\d+) "[^"]*" "([^"]*)"$/.exec(l);
      const [di, dp] = hostPort(m[1]);
      return { src: 'web', ts: kst(+m[5], MON[m[4]], +m[3], +m[6], +m[7], +m[8]), dst_ip: di, dst_port: dp, src_ip: m[2], method: m[9], uri: dec(m[10]), status: Number(m[11]), bytes: Number(m[12]), ua: m[13] };
    },
    'waf.log': (l) => {
      const kv = {};
      l.replace(/(\w+)=("([^"]*)"|\S+)/g, (_, k, v, q) => { kv[k] = q != null ? q : v; return ''; });
      const [di, dp] = hostPort(kv.dst);
      const [d, t] = kv.time.split(' ');
      return { src: 'waf', ts: `${d}T${t}+09:00`, type: kv.type, src_ip: kv.src, dst_ip: di, dst_port: dp, rule: kv.rule, pps: Number(kv.pps), status: Number(kv.code), action: kv.action };
    }
  };

  function fromCh7(files) {
    const out = [];
    for (const f of Object.keys(PARSE)) {
      const lines = String(files[f] || '').split(/\r?\n/).filter((l) => l.trim());
      lines.forEach((l, i) => {
        const e = PARSE[f](l);
        let inc = null;
        for (const [id, [a, b]] of Object.entries(LABELS7[f])) if (i + 1 >= a && i + 1 <= b) inc = id;
        out.push(Object.assign(e, { raw: l, origin: `7장 ${f}:${i + 1}`, _inc: inc }));
      });
    }
    return out;
  }

  // ── 6장: WAF 시나리오 생성기 (log_trainer의 gen/decide를 옮김. 정책은 하나로 고정) ─────
  // 원본은 시나리오마다 임계치가 달랐지만, 룰 배틀에서는 참가자가 한 정책으로 룰을 쓰므로 고정했다. [임의]
  const POLICY = { thr: 5000, multi: 5, win: 10, exempt: ['10.10.0.', '192.168.50.'] };
  const TY = [['HTTP Flood', 'HTTP GET Flood 임계치 탐지'], ['SYN Flood', 'TCP SYN Flood 임계치 탐지'], ['UDP Flood', 'UDP Flood 임계치 탐지'], ['Brute Force', '로그인 반복 시도 임계치 탐지'], ['Slowloris', '느린 HTTP 요청 임계치 탐지']];
  function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function decide(rows) {
    const p = POLICY;
    const f = { trusted: rows.every((x) => p.exempt.some((e) => x.src.startsWith(e))), sum: rows.reduce((a, x) => a + x.pps, 0), srcs: new Set(rows.map((x) => x.src)).size, err: rows.filter((x) => x.code >= 400).length * 2 > rows.length };
    f.over = f.sum >= p.thr; f.multi = f.srcs >= p.multi;
    const id = f.trusted ? 'R1' : !f.over ? 'R2' : f.multi ? 'R3' : f.err ? 'R4' : 'R5';
    return { id, verdict: id === 'R3' || id === 'R4' ? '정탐' : '오탐' };
  }
  function genCh6(n, seed) {
    const R = rng(seed), pick = (a) => a[R() * a.length | 0], int = (a, b) => a + (R() * (b - a + 1) | 0), fl = (a, b) => a + R() * (b - a);
    const p = POLICY;
    const ext = () => `${pick([45, 103, 121, 175, 211])}.${int(1, 254)}.${int(1, 254)}.${int(1, 254)}`;
    const out = [];
    for (let k = 0; k < n; k++) {
      const want = 'R' + (k % 5 + 1);
      const ty = pick(TY), dst = `172.16.1.${int(10, 60)}:${pick([80, 443, 8080])}`;
      let m, srcs, total, codes, acts = ['Block', 'Alert'];
      if (want === 'R1') { m = int(2, 4); srcs = Array.from({ length: m }, () => pick(p.exempt) + int(2, 250)); total = p.thr * fl(0.6, 2); codes = [200, 200, 304]; acts = ['Allow', 'Alert']; }
      else if (want === 'R2') { m = int(2, 6); srcs = Array.from({ length: m }, ext); total = p.thr * fl(0.1, 0.8); codes = [200, 200, 304, 404]; }
      else if (want === 'R3') { m = p.multi + int(0, 2); srcs = Array.from({ length: m }, ext); total = p.thr * fl(1.1, 2.5); codes = [503, 502, 504, 200]; }
      else { m = int(3, 5); const e = ext(); srcs = Array(m).fill(e); total = p.thr * fl(1.1, 2.5); codes = want === 'R4' ? [401, 403, 503, 500] : [200, 200, 304]; }
      const w = srcs.map(() => fl(0.7, 1.3)), ws = w.reduce((a, b) => a + b, 0);
      let sec = int(0, 50); const min = int(0, 50), hh = int(8, 22), day = int(10, 27);
      const rows = srcs.map((s, i) => { sec += int(0, 2); return { t: `2026-11-${p2(day)} ${p2(hh)}:${p2(min)}:${p2(Math.min(sec, 59))}`, type: ty[0], src: s, dst, name: ty[1], pps: Math.round(total * w[i] / ws), code: pick(codes), act: pick(acts) }; });
      out.push({ id: k + 1, rows, want });
    }
    return out;
  }
  function fromCh6(n, seed) {
    const out = [], incidents = {};
    for (const sc of genCh6(n, seed)) {
      const d = decide(sc.rows);
      const inc = d.verdict === '정탐' ? `C6-${String(sc.id).padStart(2, '0')}` : null;
      if (inc) incidents[inc] = { name: `WAF ${sc.rows[0].type} (결정표 ${d.id}) → ${sc.rows[0].dst}`, from: '6장' };
      sc.rows.forEach((r, i) => {
        const raw = `time="${r.t}" type="${r.type}" src=${r.src} dst=${r.dst} rule="${r.name}" pps=${r.pps} code=${r.code} action=${r.act}`;
        const e = PARSE['waf.log'](raw);
        out.push(Object.assign(e, { raw, origin: `6장 시나리오 ${sc.id}(${d.id}) 행 ${i + 1}`, _inc: inc }));
      });
    }
    return { events: out, incidents };
  }

  // 묶음 만들기: 이벤트에 id를 매기고, 사례 목록과 라벨을 돌려준다
  function build(files, opts) {
    opts = opts || {};
    const c6 = fromCh6(opts.ch6Scenarios || 40, opts.ch6Seed || 20261128);
    const ev = fromCh7(files).concat(c6.events).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    const labels = {};
    const meta = Object.assign({}, INCIDENTS7, c6.incidents);
    const incidents = {};
    ev.forEach((e, i) => {
      e.id = i + 1;
      if (e._inc) { labels[e.id] = e._inc; (incidents[e._inc] = incidents[e._inc] || Object.assign({ id: e._inc, eventIds: [] }, meta[e._inc])).eventIds.push(e.id); }
      delete e._inc;
    });
    return { events: ev, labels, incidents: Object.values(incidents), policy: POLICY };
  }

  return { build, decide, genCh6, POLICY, INCIDENTS7, LABELS7 };
});
