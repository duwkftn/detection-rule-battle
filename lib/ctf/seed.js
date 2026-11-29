// 가상 CTF 진행 상황 (데모·스크린샷용). 13장 가상 학생(학번)으로 팀을 만든다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CtfSeed = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const H = 3600000;
  const TEAMS = ['패킷길잡이', '로그헌터', '방화벽지기', '해시브라운', '제로데이즈', '초보탐정단'];
  const REPORTS = [
    { title: '결과 조회에서 다른 학번의 결과를 볼 수 있음', cwe: 'CWE-639', like: '상', imp: '중', good: true },
    { title: '문항 응답에 정답 후보가 함께 내려옴', cwe: 'CWE-200', like: '상', imp: '상', good: true },
    { title: '교수 비밀번호가 소스에 기본값으로 들어 있음', cwe: 'CWE-798', like: '중', imp: '상', good: true },
    { title: '로그인 버튼이 모바일에서 잘림', cwe: '', like: '하', imp: '하', good: false }
  ];
  // ctf: createCtf 결과, db: 13장 db(ctf 포함), opts: { now(ms), sids: [...], evidence: base64 PNG, store(id, b64) }
  function seed(ctf, db, opts) {
    const x = ctf.ensure(db);
    const t0 = opts.now - 5 * H;
    x.config.start = new Date(t0).toISOString();
    x.config.end = new Date(opts.now + 19 * H).toISOString();
    const sids = opts.sids.slice();
    const teams = TEAMS.map((name, i) => {
      const size = [4, 3, 4, 2, 3, 3][i];
      const members = sids.splice(0, size);
      const t = { id: 'T' + String(i + 1).padStart(3, '0'), name, code: 'DEMO' + String(i + 1).padStart(2, '0'), members, index: i, createdAt: t0 - H };
      x.teams[t.id] = t;
      members.forEach((s) => { x.members[s] = t.id; });
      return t;
    });
    const cid = 'ncs-assessment';
    const skill = [0.95, 0.85, 0.75, 0.6, 0.45, 0.2];
    let seq = 0;
    const rep = (t, k, at, body) => {
      const sid = t.members[k % t.members.length];
      const def = REPORTS[k];
      const r = {
        id: 'R' + String(++seq).padStart(4, '0'), cid, teamId: t.id, sid, title: def.title, cwe: def.cwe, evidence: [],
        steps: def.good ? '1. 학생 계정으로 로그인한다\n2. 브라우저 개발자 도구에서 GET /api/... 요청을 확인한다\n3. 요청 값을 바꿔 다시 보낸다\n4. 응답에 다른 사용자의 정보가 포함된다' : '모바일에서 로그인 화면을 열면 버튼이 잘린다',
        impact: def.good ? '수강생의 점수·답안·교수 의견 같은 성적 데이터가 권한 없는 사용자에게 노출되어 기밀성이 깨진다.' : '불편함',
        risk: { likelihood: def.like, impact: def.imp, grade: ctf.RISK[def.like][def.imp], reason: def.good ? '로그인한 학생이면 추가 도구 없이 요청 하나로 재현할 수 있다' : '' },
        status: 0, verdict: null, quality: null, vulnKey: null, fixes: [], rechecks: [], history: [{ at, by: sid, to: '접수', note: '제보' }], createdAt: at, confirmedAt: null, closedAt: null
      };
      if (opts.evidence && def.good && k !== 2) {
        const eid = 'E' + String(900 + seq) + 'demo';
        x.evidence[eid] = { reportId: r.id, teamId: t.id, mime: 'image/png', size: 396, name: 'evidence.png', at };
        opts.store(eid, opts.evidence, 'image/png');
        r.evidence.push(eid);
      }
      r.quality = { draft: ctf.draftQuality(r, r.evidence.length), final: null };
      Object.assign(r, body || {});
      x.reports.push(r);
      return r;
    };
    const mv = (r, to, at, note) => { r.history.push({ at, by: to === 3 ? r.sid : 'admin', from: ctf.STATUS[r.status], to: ctf.STATUS[to], note: note || '' }); r.status = to; };
    teams.forEach((t, i) => {
      const s = skill[i];
      // 플래그
      if (s > 0.3) {
        const at = t0 + (1 - s) * 3 * H + i * 600000;
        x.subs.push({ teamId: t.id, sid: t.members[0], cid, at: at - 300000, correct: false, text: 'NCS{ncs-assessment_test}' });
        x.subs.push({ teamId: t.id, sid: t.members[0], cid, at, correct: true, text: null });
        x.solves.push({ teamId: t.id, sid: t.members[0], cid, at });
      }
      // 제보: 실력에 따라 개수와 진행 단계가 다르다
      const n = Math.max(1, Math.round(s * 3));
      for (let k = 0; k < n; k++) {
        const at = t0 + (1.2 - s) * 2 * H + k * 40 * 60000;
        const r = rep(t, i === 5 ? 3 : k, at);
        if (i === 5) continue; // 초보탐정단: 접수만
        mv(r, 1, at + 20 * 60000, '검토 시작');
        if (k === 2 && i === 2) { r.verdict = '중복'; r.quality.final = 0; r.closedAt = at + 50 * 60000; mv(r, 4, r.closedAt, '중복 판정: R0001과 같은 결함'); continue; }
        if (i >= 3 && k === 1) continue; // 검토 중에 머묾
        r.verdict = '유효'; r.quality.final = Math.min(10, r.quality.draft.total + (s > 0.8 ? 0.5 : -1)); r.confirmedAt = at + 45 * 60000;
        mv(r, 2, r.confirmedAt, '유효 판정');
        if (s < 0.6) continue; // 확인됨에서 수정 대기
        const fixAt = r.confirmedAt + (1.3 - s) * 3 * H;
        if (fixAt > opts.now) continue;
        r.fixes.push({ at: fixAt, sid: t.members[1 % t.members.length], url: `https://github.com/example/${t.id.toLowerCase()}-assessment/commit/${(1000 + i * 7 + k).toString(16)}`, summary: '세션의 학번만 쓰도록 고치고 회귀 테스트를 추가했다' });
        mv(r, 3, fixAt, '수정 제출');
        if (i === 2 && k === 0) { r.rechecks.push({ at: fixAt + H, pass: false, note: '교수 계정 경로에서 여전히 재현됨', fixAt }); mv(r, 2, fixAt + H, '재확인 실패'); continue; }
        if (k === 1 && i === 1) continue; // 수정 완료, 재확인 대기
        r.rechecks.push({ at: fixAt + 0.5 * H, pass: true, note: '재현되지 않음', fixAt });
        r.closedAt = fixAt + 0.5 * H;
        mv(r, 4, r.closedAt, '재확인 통과');
      }
    });
    // 다른 팀 플래그 제출 (공유 의심)
    x.shares.push({ cid, teamId: teams[5].id, ownerId: teams[4].id, sid: teams[5].members[1], at: t0 + 4 * H });
    x.subs.push({ teamId: teams[5].id, sid: teams[5].members[1], cid, at: t0 + 4 * H, correct: false, text: ctf.flagFor(db, cid, teams[4].id) });
    x.seq = 100;
    return db;
  }
  return { seed };
});
