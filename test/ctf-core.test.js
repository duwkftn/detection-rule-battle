'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createCtf } = require('../lib/ctf/core');

const H = 3600000;
const T0 = Date.parse('2026-12-10T10:00:00+09:00');
const seedCh = [JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'challenges', 'ncs-assessment.json'), 'utf8'))];
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]).toString('base64');
const GOOD = {
  cid: 'ncs-assessment', title: '다른 학생의 결과를 조회할 수 있음', cwe: 'CWE-639',
  steps: '1. 학번 20260001로 로그인한다\n2. GET /api/results/net-sec-ops 요청에 다른 학번을 넣는다\n3. 응답에 다른 학생의 점수와 의견이 나온다',
  impact: '다른 학생의 점수와 교수 의견(개인정보)이 노출되어 기밀성이 깨진다. 수강생 전원이 영향을 받는다.',
  risk: { likelihood: '상', impact: '중', reason: '로그인한 학생 누구나 요청 하나로 재현되고 성적 정보가 노출된다' }
};

function setup() {
  const clock = { t: T0 };
  let r = 12345;
  const ctf = createCtf({ now: () => clock.t, random: () => (r = (r * 9301 + 49297) % 233280) / 233280, challenges: seedCh, book: { title: '책', chapters: { 13: { title: '개념 종합 점검 서버', page: 166, url: null } } } });
  const db = {};
  ctf.ensure(db);
  const store = {};
  return { ctf, db, clock, store, save: (id, b64) => { store[id] = b64; } };
}

test('팀별 동적 플래그: 팀마다 다르고, 다른 팀 플래그는 공유 의심으로 기록', () => {
  const { ctf, db } = setup();
  const a = ctf.createTeam(db, '20260001', '패킷길잡이');
  const b = ctf.createTeam(db, '20260002', '로그헌터');
  const fa = ctf.flagFor(db, 'ncs-assessment', a.id), fb = ctf.flagFor(db, 'ncs-assessment', b.id);
  assert.match(fa, /^NCS\{ncs-assessment_[0-9a-f]{24}\}$/);
  assert.notStrictEqual(fa, fb);
  const r = ctf.submit(db, '20260001', 'ncs-assessment', fb);
  assert.strictEqual(r.correct, false);
  assert.match(r.message, /다른 팀/);
  assert.strictEqual(ctf.overview(db).shares[0].owner, '로그헌터');
  assert.strictEqual(ctf.submit(db, '20260001', 'ncs-assessment', ' ' + fa + ' ').correct, true);
  // 비밀값이 다르면(다른 대회) 플래그도 다르다
  const other = setup(); other.db.ctf.secret = 'f'.repeat(32);
  assert.notStrictEqual(other.ctf.flagFor(other.db, 'ncs-assessment', a.id), fa);
});

test('제보서가 확인되기 전에는 플래그 점수 절반, 유효 판정 후 전액', () => {
  const { ctf, db } = setup();
  const t = ctf.createTeam(db, '20260001', 'A팀');
  const r = ctf.submit(db, '20260001', 'ncs-assessment', ctf.flagFor(db, 'ncs-assessment', t.id));
  assert.deepStrictEqual([r.correct, r.points, r.fullCredit], [true, 150, false]);
  assert.strictEqual(ctf.scoreboard(db).teams[0].attack, 150);
  const rep = ctf.createReport(db, '20260001', GOOD);
  assert.strictEqual(ctf.scoreboard(db).teams[0].attack, 150, '접수만으로는 아직 절반');
  ctf.triage(db, rep.id);
  ctf.verdict(db, rep.id, { verdict: '유효', quality: 8 });
  const sb = ctf.scoreboard(db).teams[0];
  assert.deepStrictEqual([sb.attack, sb.report, sb.total], [300, 40, 340]);
});

test('제출 속도 제한: 문제별 1분 5회', () => {
  const { ctf, db, clock } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  for (let i = 0; i < 5; i++) { ctf.submit(db, '20260001', 'ncs-assessment', 'NCS{x' + i + '}'); clock.t += 1000; }
  assert.throws(() => ctf.submit(db, '20260001', 'ncs-assessment', 'NCS{y}'), (e) => e.status === 429 && e.extra.waitMs > 0);
  clock.t += 60000;
  assert.strictEqual(ctf.submit(db, '20260001', 'ncs-assessment', 'NCS{z}').correct, false);
});

test('제보서 품질 초안: 항목별 점수, 증거 첨부 반영', () => {
  const { ctf, db, save } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  const weak = ctf.createReport(db, '20260001', Object.assign({}, GOOD, { steps: '로그인하고 이것저것 해 봄', impact: '위험한 것 같음', risk: { likelihood: '하', impact: '하', reason: '' } }));
  assert.strictEqual(weak.quality.draft.total, 0);
  assert.strictEqual(weak.risk.grade, '낮음');
  const good = ctf.createReport(db, '20260001', GOOD);
  assert.strictEqual(good.quality.draft.total, 9);
  assert.strictEqual(good.risk.grade, '높음');
  const withEv = ctf.addEvidence(db, '20260001', good.id, { name: 'shot.png', dataUrl: PNG }, save);
  assert.strictEqual(withEv.quality.draft.total, 10);
  assert.throws(() => ctf.addEvidence(db, '20260001', good.id, { dataUrl: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64') }, save), /형식과 맞지/);
  assert.throws(() => ctf.addEvidence(db, '20260001', good.id, { dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }, save), /PNG 또는 JPEG/);
  // 다른 팀은 남의 증거·제보서를 볼 수 없다
  ctf.createTeam(db, '20260002', 'B팀');
  assert.throws(() => ctf.getReport(db, '20260002', good.id), /찾을 수 없습니다/);
  assert.throws(() => ctf.evidenceMeta(db, withEv.evidence[0].id, { sid: '20260002' }), /없음/);
  assert.ok(ctf.evidenceMeta(db, withEv.evidence[0].id, { admin: true }));
});

test('상태 5단계와 수정·재확인: 실패하면 확인됨으로 돌아가고, 통과 시각으로 방어 점수', () => {
  const { ctf, db, clock } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  const r = ctf.createReport(db, '20260001', GOOD);
  assert.strictEqual(r.statusName, '접수');
  assert.throws(() => ctf.submitFix(db, '20260001', r.id, { url: 'https://example.test/c/1', summary: '쿼리의 sid를 무시하도록 고침' }), /확인됨 상태에서만/);
  ctf.triage(db, r.id);
  assert.throws(() => ctf.updateReport(db, '20260001', r.id, { title: '바꾼 제목입니다' }), /검토가 시작된/);
  ctf.verdict(db, r.id, { verdict: '유효', quality: 9 });
  clock.t += 6 * H;
  ctf.submitFix(db, '20260001', r.id, { url: 'https://example.test/c/1', summary: '쿼리의 sid를 무시하도록 고침' });
  assert.strictEqual(ctf.getReport(db, '20260001', r.id).statusName, '수정 완료');
  ctf.recheck(db, r.id, { pass: false, note: '교수 계정으로는 여전히 재현됨' });
  assert.strictEqual(ctf.getReport(db, '20260001', r.id).statusName, '확인됨');
  clock.t += 6 * H;
  ctf.submitFix(db, '20260001', r.id, { url: 'https://example.test/c/2', summary: '세션 학번만 쓰도록 고치고 테스트 추가' });
  clock.t += 30 * H; // 재확인이 늦어도 방어 점수는 수정 제출 시각 기준
  const done = ctf.recheck(db, r.id, { pass: true });
  assert.strictEqual(done.statusName, '종결');
  assert.deepStrictEqual(done.history.map((h) => h.to), ['접수', '검토 중', '확인됨', '수정 완료', '확인됨', '수정 완료', '종결']);
  assert.strictEqual(done.defense, 75, '확인 후 12시간 → 100 × (1 − 12/48)');
  assert.strictEqual(ctf.scoreboard(db).teams[0].defense, 75);
});

test('중복·무효 판정은 바로 종결, 점수 없음', () => {
  const { ctf, db } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  const r = ctf.createReport(db, '20260001', GOOD);
  ctf.triage(db, r.id);
  const v = ctf.verdict(db, r.id, { verdict: '중복', note: 'R0001과 같음' });
  assert.deepStrictEqual([v.statusName, v.quality.final], ['종결', 0]);
  assert.strictEqual(ctf.scoreboard(db).teams[0].report, 0);
});

test('문제 등록: 검증, 비공개 설명서는 참가자 응답에 없다', () => {
  const { ctf, db } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  assert.throws(() => ctf.createChallenge(db, { id: 'Bad ID' }), /id는/);
  assert.throws(() => ctf.createChallenge(db, { id: 'sqli-lab', title: 'SQLi', unit: '애플리케이션 보안', description: 'd', repoUrl: 'javascript:alert(1)', version: 'v1', writeup: 'w' }), /https/);
  const c = ctf.createChallenge(db, { id: 'sqli-lab', title: 'SQL 인젝션 실험실 v1', unit: '애플리케이션 보안', chapter: 5, description: '설명', repoUrl: 'https://github.com/duwkftn/SQLi-Lab-Vulnerable-vs-Safe-Login', version: 'v1.0-ctf', writeup: '비밀 풀이', flagEnv: 'CTF_FLAG_SQLI', vulns: [{ key: 'login-sqli', title: '로그인 SQLi', cwe: 'CWE-89' }] });
  assert.strictEqual(c.published, false, '새 문제는 비공개로 시작');
  assert.strictEqual(ctf.listChallenges(db, '20260001').challenges.length, 1);
  ctf.updateChallenge(db, 'sqli-lab', { published: true });
  const list = JSON.stringify(ctf.listChallenges(db, '20260001'));
  assert.ok(list.includes('sqli-lab') && !list.includes('비밀 풀이') && !list.includes('login-sqli') && !list.includes('CTF_FLAG'));
  assert.strictEqual(ctf.writeup(db, 'sqli-lab').writeup, '비밀 풀이');
  // 배포: 같은 저장소의 문제는 한 인스턴스에 환경 변수로 함께 넣는다
  const dep = ctf.deployment(db)[0];
  assert.strictEqual(dep.port, 4001);
  assert.strictEqual(dep.targets.length, 2);
  assert.match(dep.targets[1].env[0], /^CTF_FLAG_SQLI=NCS\{sqli-lab_/);
});

test('대회 시작 전·종료 후', () => {
  const { ctf, db, clock } = setup();
  ctf.createTeam(db, '20260001', 'A팀');
  ctf.setConfig(db, { start: new Date(T0 + H).toISOString(), end: new Date(T0 + 5 * H).toISOString() });
  assert.throws(() => ctf.listChallenges(db, '20260001'), /시작 전/);
  clock.t = T0 + 6 * H;
  assert.throws(() => ctf.submit(db, '20260001', 'ncs-assessment', 'NCS{x}'), /끝났습니다/);
  assert.throws(() => ctf.setConfig(db, { start: new Date(T0 + 5 * H).toISOString(), end: new Date(T0).toISOString() }), /종료는 시작보다/);
});
