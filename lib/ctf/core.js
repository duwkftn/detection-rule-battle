// CTF 로직: 문제 등록·배포, 팀, 팀별 동적 플래그와 제출 제한, 결함 제보함(5단계), 수정·재확인, 점수(공격·보고·방어)
// 13장 종합 점검 서버의 같은 데이터(db)에 db.ctf 로 붙는다. 저장 방식과 HTTP를 모르는 순수 로직.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../sha256'));
  else root.Ctf = factory(root.sha256);
})(typeof self !== 'undefined' ? self : this, function (sha256) {
  'use strict';

  const STATUS = ['접수', '검토 중', '확인됨', '수정 완료', '종결'];
  const VERDICTS = ['유효', '중복', '무효'];
  const LEVELS = ['상', '중', '하'];
  // 가능성 × 영향 → 리스크 등급 [임의] (위험 매트릭스)
  const RISK = { 상: { 상: '긴급', 중: '높음', 하: '보통' }, 중: { 상: '높음', 중: '보통', 하: '낮음' }, 하: { 상: '보통', 중: '낮음', 하: '낮음' } };
  const RATE = { perChallenge: 5, perTeam: 20, window: 60000 }; // 1분 안의 제출 횟수 [임의]
  const SCORE = { reportUnit: 5, defenseBase: 100, defenseFloor: 0.2 }; // [임의]

  function httpErr(status, message, extra) { const e = new Error(message); e.status = status; if (extra) e.extra = extra; return e; }

  function createCtf(opts) {
    opts = opts || {};
    const now = opts.now || (() => Date.now());
    const random = opts.random || Math.random;
    const book = opts.book || { title: '', chapters: {} };
    const seedChallenges = opts.challenges || [];

    function ensure(db) {
      if (!db.ctf) {
        let secret = '';
        for (let i = 0; i < 32; i++) secret += Math.floor(random() * 16).toString(16);
        db.ctf = {
          secret, seq: 0,
          config: { start: null, end: null, teamMax: 4, instanceTemplate: 'http://127.0.0.1:{port}/', basePort: 4001, fixWindowHours: 48 },
          challenges: seedChallenges.map((c, i) => Object.assign({ order: i + 1, published: true, createdAt: now() }, JSON.parse(JSON.stringify(c)))),
          teams: {}, members: {}, solves: [], subs: [], shares: [], reports: [], evidence: {}
        };
      }
      return db.ctf;
    }
    const ms = (iso) => (iso ? Date.parse(iso) : null);
    function phase(db) {
      const c = ensure(db).config, t = now();
      if (c.start && t < ms(c.start)) return 'before';
      if (c.end && t >= ms(c.end)) return 'ended';
      return 'running';
    }
    const nextId = (db, p) => p + String(++ensure(db).seq).padStart(4, '0');
    const chOf = (db, id, admin) => {
      const c = ensure(db).challenges.find((x) => x.id === id);
      if (!c || (!admin && !c.published)) throw httpErr(404, '문제를 찾을 수 없습니다');
      return c;
    };
    function teamOf(db, sid) {
      const x = ensure(db);
      const t = x.members[sid] && x.teams[x.members[sid]];
      if (!t) throw httpErr(409, '먼저 팀을 만들거나 참가하세요', { needTeam: true });
      return t;
    }
    const needOpen = (db) => { if (phase(db) === 'before') throw httpErr(403, `대회 시작 전입니다 (${ensure(db).config.start})`); };
    const chapterRef = (c) => { const ch = book.chapters && book.chapters[String(c.chapter)]; return ch ? { chapter: c.chapter, title: ch.title, page: ch.page, url: ch.url, book: book.title } : null; };

    // ── 팀별 동적 플래그 ─────────────────────────────────
    function flagFor(db, cid, teamId) { return `NCS{${cid}_${sha256.hmac(ensure(db).secret, `${cid}:${teamId}`).slice(0, 24)}}`; }
    function instanceOf(db, t) {
      const c = ensure(db).config;
      return c.instanceTemplate.replace('{team}', t.id).replace('{port}', String(c.basePort + t.index));
    }

    // ── 팀 ────────────────────────────────────────────
    function myTeam(db, sid) {
      const x = ensure(db);
      const t = x.members[sid] && x.teams[x.members[sid]];
      return t ? { id: t.id, name: t.name, code: t.code, members: t.members, instance: instanceOf(db, t) } : null;
    }
    function createTeam(db, sid, name) {
      const x = ensure(db);
      if (x.members[sid]) throw httpErr(409, '이미 팀에 속해 있습니다');
      const n = String(name || '').trim();
      if (n.length < 2 || n.length > 20) throw httpErr(400, '팀 이름은 2~20자입니다');
      if (Object.values(x.teams).some((t) => t.name === n)) throw httpErr(409, '이미 있는 팀 이름입니다');
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code;
      do { code = ''; for (let i = 0; i < 6; i++) code += A[Math.floor(random() * A.length)]; } while (Object.values(x.teams).some((t) => t.code === code));
      const id = 'T' + String(Object.keys(x.teams).length + 1).padStart(3, '0');
      x.teams[id] = { id, name: n, code, members: [sid], index: Object.keys(x.teams).length, createdAt: now() };
      x.members[sid] = id;
      return myTeam(db, sid);
    }
    function joinTeam(db, sid, code) {
      const x = ensure(db);
      if (x.members[sid]) throw httpErr(409, '이미 팀에 속해 있습니다');
      const t = Object.values(x.teams).find((y) => y.code === String(code || '').trim().toUpperCase());
      if (!t) throw httpErr(404, '참가 코드가 맞지 않습니다');
      if (t.members.length >= x.config.teamMax) throw httpErr(409, `팀 정원(${x.config.teamMax}명)이 찼습니다`);
      t.members.push(sid); x.members[sid] = t.id;
      return myTeam(db, sid);
    }

    // ── 문제 ──────────────────────────────────────────
    const PUBLIC_FIELDS = ['id', 'title', 'unit', 'chapter', 'summary', 'description', 'repoUrl', 'version', 'points'];
    function publicChallenge(db, c, t) {
      const x = ensure(db);
      const o = {};
      for (const k of PUBLIC_FIELDS) o[k] = c[k];
      o.book = chapterRef(c);
      o.solves = x.solves.filter((s) => s.cid === c.id).length;
      if (t) {
        const s = x.solves.find((y) => y.cid === c.id && y.teamId === t.id);
        o.solved = s ? { at: s.at, by: s.sid } : null;
        o.instance = instanceOf(db, t);
        o.reports = x.reports.filter((r) => r.cid === c.id && r.teamId === t.id).map((r) => ({ id: r.id, title: r.title, status: STATUS[r.status], verdict: r.verdict }));
        o.fullCredit = hasValidReport(db, t.id, c.id);
      }
      return o;
    }
    function listChallenges(db, sid) {
      needOpen(db);
      const t = teamOf(db, sid);
      return { phase: phase(db), challenges: ensure(db).challenges.filter((c) => c.published).sort((a, b) => a.order - b.order).map((c) => publicChallenge(db, c, t)) };
    }
    function getChallenge(db, sid, cid) { needOpen(db); const t = teamOf(db, sid); return publicChallenge(db, chOf(db, cid), t); }

    function validateChallenge(input, isNew, db) {
      const c = {};
      const str = (k, max, req) => {
        if (input[k] == null) { if (req && isNew) throw httpErr(400, `${k}가 없습니다`); return; }
        const v = String(input[k]).trim();
        if (req && !v) throw httpErr(400, `${k}가 비었습니다`);
        if (v.length > max) throw httpErr(400, `${k}는 ${max}자 이하`);
        c[k] = v;
      };
      if (isNew) {
        const id = String(input.id || '').trim();
        if (!/^[a-z0-9][a-z0-9-]{2,30}$/.test(id)) throw httpErr(400, 'id는 영문 소문자·숫자·하이픈 3~31자');
        if (ensure(db).challenges.some((x) => x.id === id)) throw httpErr(409, '이미 있는 id');
        c.id = id;
      }
      str('title', 60, true); str('unit', 40, true); str('summary', 200, false); str('description', 4000, true);
      str('repoUrl', 300, true); str('version', 40, true); str('writeup', 20000, true); str('flagEnv', 40, false);
      if (c.repoUrl && !/^https:\/\/[^\s"'<>]+$/.test(c.repoUrl)) throw httpErr(400, 'repoUrl은 https:// 주소');
      if (c.flagEnv && !/^[A-Z][A-Z0-9_]{2,39}$/.test(c.flagEnv)) throw httpErr(400, 'flagEnv는 대문자 환경 변수 이름');
      if (input.points != null) { const p = Math.floor(Number(input.points)); if (!(p >= 50 && p <= 1000)) throw httpErr(400, '배점은 50~1000'); c.points = p; }
      else if (isNew) c.points = 300;
      if (input.chapter != null) { const ch = Number(input.chapter); if (!Number.isInteger(ch) || ch < 0 || ch > 15) throw httpErr(400, 'chapter는 0~15'); c.chapter = ch; }
      if (input.published != null) c.published = !!input.published;
      if (input.vulns != null) {
        if (!Array.isArray(input.vulns) || input.vulns.length > 20) throw httpErr(400, 'vulns는 20개 이하 배열');
        c.vulns = input.vulns.map((v) => {
          const key = String(v.key || '').trim(), title = String(v.title || '').trim();
          if (!/^[a-z0-9-]{2,30}$/.test(key) || !title) throw httpErr(400, '결함 항목은 key(영문)와 title이 필요합니다');
          return { key, title: title.slice(0, 80), cwe: /^CWE-\d+$/.test(v.cwe || '') ? v.cwe : '' };
        });
      }
      return c;
    }
    function createChallenge(db, input) {
      const x = ensure(db);
      const c = validateChallenge(input || {}, true, db);
      const full = Object.assign({ chapter: 13, summary: '', flagEnv: 'CTF_FLAG', vulns: [], published: false, order: x.challenges.length + 1, createdAt: now() }, c);
      x.challenges.push(full);
      return adminChallenge(db, full);
    }
    function updateChallenge(db, id, input) {
      const c = chOf(db, id, true);
      Object.assign(c, validateChallenge(input || {}, false, db));
      return adminChallenge(db, c);
    }
    function adminChallenge(db, c) { return Object.assign({}, c, { book: chapterRef(c), solves: ensure(db).solves.filter((s) => s.cid === c.id).length }); }

    // ── 제출 ──────────────────────────────────────────
    function rateCheck(db, t, cid) {
      const x = ensure(db), since = now() - RATE.window;
      const mine = x.subs.filter((s) => s.teamId === t.id && s.at > since);
      const perC = mine.filter((s) => s.cid === cid);
      if (perC.length >= RATE.perChallenge) return perC[perC.length - RATE.perChallenge].at + RATE.window - now();
      if (mine.length >= RATE.perTeam) return mine[mine.length - RATE.perTeam].at + RATE.window - now();
      return 0;
    }
    function submit(db, sid, cid, flag) {
      needOpen(db);
      if (phase(db) === 'ended') throw httpErr(403, '대회가 끝났습니다');
      const x = ensure(db);
      const t = teamOf(db, sid);
      const c = chOf(db, cid);
      if (x.solves.some((s) => s.teamId === t.id && s.cid === cid)) return { correct: true, already: true, message: '이미 팀이 푼 문제입니다' };
      const text = String(flag == null ? '' : flag).normalize('NFKC').trim().slice(0, 200);
      if (!text) throw httpErr(400, '플래그를 입력하세요');
      const wait = rateCheck(db, t, cid);
      if (wait > 0) throw httpErr(429, `제출이 너무 잦습니다. ${Math.ceil(wait / 1000)}초 뒤에 다시 하세요`, { waitMs: wait });
      const at = now();
      const ok = text === flagFor(db, cid, t.id);
      x.subs.push({ teamId: t.id, sid, cid, at, correct: ok, text: ok ? null : text.slice(0, 100) });
      if (ok) {
        x.solves.push({ teamId: t.id, sid, cid, at });
        const full = hasValidReport(db, t.id, cid);
        return { correct: true, points: full ? c.points : c.points / 2, fullCredit: full, message: full ? '정답!' : '정답! 결함 제보서가 확인되기 전까지는 점수의 절반만 인정됩니다' };
      }
      // 다른 팀의 플래그를 냈다면 공유 의심으로 기록한다
      const owner = Object.values(x.teams).find((o) => o.id !== t.id && flagFor(db, cid, o.id) === text);
      if (owner) x.shares.push({ cid, teamId: t.id, ownerId: owner.id, sid, at });
      return { correct: false, message: owner ? '다른 팀 인스턴스의 플래그입니다. 플래그는 팀마다 다릅니다' : '틀렸습니다' };
    }

    // ── 결함 제보 ─────────────────────────────────────
    function hasValidReport(db, teamId, cid) { return ensure(db).reports.some((r) => r.teamId === teamId && r.cid === cid && r.verdict === '유효'); }
    // 제보서 품질 초안 (10점) [임의]
    function draftQuality(r, evidenceCount) {
      const steps = String(r.steps || '').split(/\n/).filter((l) => /^\s*(\d+[.)]|[-*•])\s+\S/.test(l)).length;
      const detail = /(\/api\/|https?:\/\/|\b(GET|POST|PUT|DELETE)\b|[?&]\w+=)/i.test(r.steps || '');
      const impact = String(r.impact || '');
      const impactOk = impact.replace(/\s/g, '').length >= 30 && /(개인정보|점수|답안|성적|계정|권한|비밀번호|데이터|유출|변조|노출|탈취|무결성|기밀성|가용성)/.test(impact);
      const reasonOk = String(r.risk && r.risk.reason || '').replace(/\s/g, '').length >= 20;
      const items = [
        { key: 'steps', label: '재현 절차 3단계 이상(번호 목록)', points: 3, got: steps >= 3 ? 3 : steps === 2 ? 1.5 : 0 },
        { key: 'detail', label: '요청 경로·메서드·파라미터를 구체적으로', points: 2, got: detail ? 2 : 0 },
        { key: 'impact', label: '영향: 무엇이 어떻게 피해를 입는지(30자 이상)', points: 2, got: impactOk ? 2 : 0 },
        { key: 'risk', label: '리스크 등급과 근거(20자 이상)', points: 2, got: reasonOk ? 2 : 0 },
        { key: 'evidence', label: '증거 화면 첨부', points: 1, got: evidenceCount > 0 ? 1 : 0 }
      ];
      return { total: items.reduce((a, i) => a + i.got, 0), items };
    }
    function reportView(db, r, admin) {
      const x = ensure(db);
      const c = x.challenges.find((y) => y.id === r.cid);
      const o = {
        id: r.id, cid: r.cid, challenge: c ? c.title : r.cid, team: x.teams[r.teamId] ? x.teams[r.teamId].name : r.teamId, sid: r.sid,
        title: r.title, steps: r.steps, impact: r.impact, cwe: r.cwe, risk: r.risk, evidence: r.evidence.map((id) => Object.assign({ id }, x.evidence[id] ? { mime: x.evidence[id].mime, size: x.evidence[id].size, name: x.evidence[id].name } : {})),
        status: r.status, statusName: STATUS[r.status], verdict: r.verdict, quality: r.quality, vulnKey: r.vulnKey,
        fixes: r.fixes, rechecks: r.rechecks, history: r.history, createdAt: r.createdAt, confirmedAt: r.confirmedAt, closedAt: r.closedAt,
        defense: defensePoints(db, r)
      };
      if (admin && c) o.vulns = c.vulns;
      return o;
    }
    function cleanReport(input) {
      const g = (k, max, min) => { const v = String(input[k] || '').trim(); if (v.length < (min || 0)) throw httpErr(400, `${k}를 ${min}자 이상 쓰세요`); if (v.length > max) throw httpErr(400, `${k}는 ${max}자 이하`); return v; };
      const like = input.risk && input.risk.likelihood, imp = input.risk && input.risk.impact;
      if (!LEVELS.includes(like) || !LEVELS.includes(imp)) throw httpErr(400, '가능성·영향은 상/중/하');
      const cwe = String(input.cwe || '').trim();
      if (cwe && !/^CWE-\d{1,4}$/.test(cwe)) throw httpErr(400, 'CWE 형식은 CWE-123');
      return {
        title: g('title', 100, 5), steps: g('steps', 4000, 10), impact: g('impact', 2000, 5), cwe,
        risk: { likelihood: like, impact: imp, grade: RISK[like][imp], reason: String((input.risk && input.risk.reason) || '').trim().slice(0, 1000) }
      };
    }
    function createReport(db, sid, input) {
      needOpen(db);
      const x = ensure(db);
      const t = teamOf(db, sid);
      const c = chOf(db, String(input && input.cid));
      if (x.reports.filter((r) => r.teamId === t.id && r.cid === c.id).length >= 10) throw httpErr(409, '한 문제에 제보서는 10개까지');
      const body = cleanReport(input || {});
      const r = Object.assign({ id: nextId(db, 'R'), cid: c.id, teamId: t.id, sid, evidence: [], status: 0, verdict: null, quality: null, vulnKey: null, fixes: [], rechecks: [], history: [], createdAt: now(), confirmedAt: null, closedAt: null }, body);
      r.quality = { draft: draftQuality(r, 0), final: null };
      r.history.push({ at: now(), by: sid, to: STATUS[0], note: '제보' });
      x.reports.push(r);
      return reportView(db, r);
    }
    function reportOf(db, id) { const r = ensure(db).reports.find((y) => y.id === id); if (!r) throw httpErr(404, '제보서를 찾을 수 없습니다'); return r; }
    function ownReport(db, sid, id) { const r = reportOf(db, id); if (r.teamId !== teamOf(db, sid).id) throw httpErr(404, '제보서를 찾을 수 없습니다'); return r; }
    function updateReport(db, sid, id, input) {
      const r = ownReport(db, sid, id);
      if (r.status !== 0) throw httpErr(409, '검토가 시작된 제보서는 고칠 수 없습니다');
      Object.assign(r, cleanReport(Object.assign({}, r, input || {}, { risk: Object.assign({}, r.risk, (input || {}).risk) })));
      r.quality.draft = draftQuality(r, r.evidence.length);
      return reportView(db, r);
    }
    // 증거 화면: PNG/JPEG만, 1MB 이하, 내용의 매직 바이트로 형식을 확인한다
    function addEvidence(db, sid, id, file, store) {
      const r = ownReport(db, sid, id);
      if (r.status > 2) throw httpErr(409, '이 단계에서는 증거를 추가할 수 없습니다');
      if (r.evidence.length >= 5) throw httpErr(409, '증거는 5개까지');
      const m = /^data:(image\/(png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(String(file && file.dataUrl || ''));
      if (!m) throw httpErr(400, 'PNG 또는 JPEG 이미지만 올릴 수 있습니다');
      const b64 = m[3];
      const size = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
      if (size > 1048576) throw httpErr(413, '이미지는 1MB 이하');
      const head = typeof atob === 'function' ? atob(b64.slice(0, 16)) : Buffer.from(b64.slice(0, 16), 'base64').toString('binary');
      const isPng = head.charCodeAt(0) === 0x89 && head.slice(1, 4) === 'PNG';
      const isJpg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8;
      if ((m[1] === 'image/png' && !isPng) || (m[1] === 'image/jpeg' && !isJpg)) throw httpErr(400, '파일 내용이 이미지 형식과 맞지 않습니다');
      const eid = nextId(db, 'E') + Math.floor(random() * 1e9).toString(36);
      ensure(db).evidence[eid] = { reportId: r.id, teamId: r.teamId, mime: m[1], size, name: String(file.name || 'evidence').replace(/[^\w.\-가-힣]/g, '_').slice(0, 60), at: now() };
      store(eid, b64, m[1]);
      r.evidence.push(eid);
      if (r.quality.final == null) r.quality.draft = draftQuality(r, r.evidence.length);
      return reportView(db, r);
    }
    function evidenceMeta(db, eid, viewer) {
      const e = ensure(db).evidence[eid];
      if (!e) throw httpErr(404, '없음');
      if (!viewer.admin && e.teamId !== (ensure(db).members[viewer.sid] || null)) throw httpErr(404, '없음');
      return e;
    }
    function listReports(db, sid) { const t = teamOf(db, sid); return ensure(db).reports.filter((r) => r.teamId === t.id).map((r) => reportView(db, r)).reverse(); }
    function getReport(db, sid, id) { return reportView(db, ownReport(db, sid, id)); }

    const move = (r, to, by, note) => { r.history.push({ at: now(), by, from: STATUS[r.status], to: STATUS[to], note: note || '' }); r.status = to; };
    function submitFix(db, sid, id, input) {
      const r = ownReport(db, sid, id);
      if (r.status !== 2) throw httpErr(409, '확인됨 상태에서만 수정을 제출할 수 있습니다');
      const url = String(input && input.url || '').trim(), summary = String(input && input.summary || '').trim();
      if (!/^https:\/\/[^\s"'<>]{5,300}$/.test(url)) throw httpErr(400, '수정 커밋·PR 주소(https://)가 필요합니다');
      if (summary.length < 10 || summary.length > 2000) throw httpErr(400, '수정 내용을 10~2000자로 설명하세요');
      r.fixes.push({ at: now(), sid, url, summary });
      move(r, 3, sid, '수정 제출: ' + url);
      return reportView(db, r);
    }
    // 관리자: 검토 시작 → 판정 → 재확인
    function adminReports(db, filter) {
      let list = ensure(db).reports;
      if (filter && filter.status != null && filter.status !== '') list = list.filter((r) => r.status === Number(filter.status));
      return list.map((r) => reportView(db, r, true)).reverse();
    }
    function adminReport(db, id) { return reportView(db, reportOf(db, id), true); }
    function triage(db, id) { const r = reportOf(db, id); if (r.status !== 0) throw httpErr(409, '접수 상태가 아닙니다'); move(r, 1, 'admin', '검토 시작'); return adminReport(db, id); }
    function verdict(db, id, input) {
      const r = reportOf(db, id);
      if (r.status !== 1) throw httpErr(409, '검토 중 상태에서만 판정합니다');
      const v = input && input.verdict;
      if (!VERDICTS.includes(v)) throw httpErr(400, '판정은 유효/중복/무효');
      const note = String(input.note || '').slice(0, 1000);
      r.verdict = v;
      if (v === '유효') {
        const q = Number(input.quality);
        if (!(q >= 0 && q <= 10) || Math.round(q * 2) !== q * 2) throw httpErr(400, '품질 점수는 0~10 (0.5 단위)');
        r.quality.final = q;
        if (input.vulnKey) { const c = chOf(db, r.cid, true); if (!c.vulns.some((x) => x.key === input.vulnKey)) throw httpErr(400, '등록되지 않은 결함 항목'); r.vulnKey = input.vulnKey; }
        if (input.grade && ['긴급', '높음', '보통', '낮음'].includes(input.grade)) r.risk.gradeFinal = input.grade;
        r.confirmedAt = now();
        move(r, 2, 'admin', '유효 판정' + (note ? ': ' + note : ''));
      } else {
        r.quality.final = 0;
        r.closedAt = now();
        move(r, 4, 'admin', `${v} 판정` + (note ? ': ' + note : ''));
      }
      return adminReport(db, id);
    }
    function recheck(db, id, input) {
      const r = reportOf(db, id);
      if (r.status !== 3) throw httpErr(409, '수정 완료 상태에서만 재확인합니다');
      const pass = !!(input && input.pass);
      const note = String(input && input.note || '').slice(0, 1000);
      r.rechecks.push({ at: now(), pass, note, fixAt: r.fixes[r.fixes.length - 1].at });
      if (pass) { r.closedAt = now(); move(r, 4, 'admin', '재확인 통과' + (note ? ': ' + note : '')); }
      else move(r, 2, 'admin', '재확인 실패' + (note ? ': ' + note : ''));
      return adminReport(db, id);
    }

    // ── 점수 ──────────────────────────────────────────
    // 방어: 확인된 뒤 통과한 수정을 낸 시각까지 걸린 시간으로. 0시간이면 100점, 기한(48시간)에 가까울수록 줄어 최소 20% [임의]
    function defensePoints(db, r) {
      const ok = r.rechecks.find((k) => k.pass);
      if (!ok || !r.confirmedAt) return 0;
      const h = (ok.fixAt - r.confirmedAt) / 3600000;
      const f = Math.max(SCORE.defenseFloor, 1 - h / ensure(db).config.fixWindowHours);
      return Math.round(SCORE.defenseBase * f);
    }
    function scoreboard(db) {
      const x = ensure(db);
      const rows = Object.values(x.teams).map((t) => {
        let attack = 0, half = 0, last = 0;
        for (const s of x.solves.filter((y) => y.teamId === t.id)) {
          const c = x.challenges.find((y) => y.id === s.cid);
          if (!c || !c.published) continue;
          const full = hasValidReport(db, t.id, s.cid);
          attack += full ? c.points : c.points / 2;
          if (!full) half++;
          last = Math.max(last, s.at);
        }
        const mine = x.reports.filter((r) => r.teamId === t.id);
        const valid = mine.filter((r) => r.verdict === '유효');
        const report = valid.reduce((a, r) => a + (r.quality.final || 0) * SCORE.reportUnit, 0);
        const defense = mine.reduce((a, r) => a + defensePoints(db, r), 0);
        for (const r of valid) last = Math.max(last, r.confirmedAt || 0, r.closedAt || 0);
        return {
          id: t.id, name: t.name, members: t.members.length, attack, report, defense, total: attack + report + defense,
          solves: x.solves.filter((y) => y.teamId === t.id).length, halfCredit: half, validReports: valid.length, fixed: mine.filter((r) => r.rechecks.some((k) => k.pass)).length, lastAt: last || null
        };
      }).sort((a, b) => b.total - a.total || (a.lastAt || Infinity) - (b.lastAt || Infinity));
      rows.forEach((r, i) => { r.rank = i + 1; });
      return { phase: phase(db), config: { start: x.config.start, end: x.config.end }, teams: rows };
    }

    // ── 관리자 ────────────────────────────────────────
    function overview(db) {
      const x = ensure(db);
      return {
        phase: phase(db), config: x.config,
        challenges: x.challenges.slice().sort((a, b) => a.order - b.order).map((c) => Object.assign(adminChallenge(db, c), {
          attempts: x.subs.filter((s) => s.cid === c.id).length,
          reports: x.reports.filter((r) => r.cid === c.id).length,
          solveRate: Object.keys(x.teams).length ? x.solves.filter((s) => s.cid === c.id).length / Object.keys(x.teams).length : 0
        })),
        teams: Object.values(x.teams).map((t) => ({ id: t.id, name: t.name, members: t.members, instance: instanceOf(db, t) })),
        shares: x.shares.map((s) => ({ cid: s.cid, team: x.teams[s.teamId].name, owner: x.teams[s.ownerId].name, sid: s.sid, at: s.at })),
        counts: { reports: STATUS.map((n, i) => ({ status: n, n: x.reports.filter((r) => r.status === i).length })) }
      };
    }
    // 배포: 팀 인스턴스마다 넣을 플래그 환경 변수 (관리자만)
    function deployment(db) {
      const x = ensure(db);
      const pub = x.challenges.filter((c) => c.published);
      const repos = {};
      for (const c of pub) (repos[c.repoUrl + '@' + c.version] = repos[c.repoUrl + '@' + c.version] || []).push(c);
      return Object.values(x.teams).map((t) => ({
        team: t.name, id: t.id, instance: instanceOf(db, t), port: x.config.basePort + t.index,
        targets: Object.entries(repos).map(([k, cs]) => ({ repo: k, env: cs.map((c) => `${c.flagEnv}=${flagFor(db, c.id, t.id)}`) }))
      }));
    }
    function setConfig(db, input) {
      const c = Object.assign({}, ensure(db).config);
      for (const k of ['start', 'end']) if (k in input) {
        if (!input[k]) c[k] = null;
        else { const v = Date.parse(input[k]); if (!Number.isFinite(v)) throw httpErr(400, `${k} 시각 형식 오류`); c[k] = new Date(v).toISOString(); }
      }
      if (c.start && c.end && ms(c.start) >= ms(c.end)) throw httpErr(400, '종료는 시작보다 뒤여야 합니다');
      if (input.teamMax != null) { const n = Math.floor(Number(input.teamMax)); if (!(n >= 1 && n <= 10)) throw httpErr(400, '팀 정원은 1~10'); c.teamMax = n; }
      if (input.instanceTemplate != null) { const s = String(input.instanceTemplate).trim(); if (!/^https?:\/\/[^\s"'<>]+$/.test(s) || s.length > 200) throw httpErr(400, '인스턴스 주소 형식 오류'); c.instanceTemplate = s; }
      if (input.basePort != null) { const p = Math.floor(Number(input.basePort)); if (!(p >= 1024 && p <= 60000)) throw httpErr(400, '포트는 1024~60000'); c.basePort = p; }
      if (input.fixWindowHours != null) { const h = Number(input.fixWindowHours); if (!(h >= 1 && h <= 720)) throw httpErr(400, '수정 기한은 1~720시간'); c.fixWindowHours = h; }
      ensure(db).config = c;
      return overview(db);
    }
    function writeup(db, id) { const c = chOf(db, id, true); return { id: c.id, title: c.title, writeup: c.writeup, vulns: c.vulns }; }

    return {
      STATUS, RISK, RATE, SCORE, ensure, phase, flagFor, myTeam, createTeam, joinTeam, listChallenges, getChallenge,
      createChallenge, updateChallenge, submit, createReport, updateReport, addEvidence, evidenceMeta, listReports, getReport, submitFix,
      adminReports, adminReport, triage, verdict, recheck, scoreboard, overview, deployment, setConfig, writeup, draftQuality, defensePoints
    };
  }

  return { createCtf, httpErr, STATUS, RISK };
});
