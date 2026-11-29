'use strict';
// CTF HTTP 전 과정: 13장 로그인 세션 그대로 → 팀 → 배포 정보 → 플래그 제출(속도 제한) → 제보·증거 → 판정 → 수정·재확인 → 점수판
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctf14-'));
const { server } = createServer({ dataDir: tmp, specPath: path.join(tmp, 'SPEC.md'), password: 'prof-test', log: () => {} });
let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, p, body, headers) => {
    const r = await fetch(base + p, { method, headers: Object.assign({ cookie }, body !== undefined ? { 'content-type': 'application/json' } : {}, headers || {}), body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
}
// 증거 이미지: PNG 서명 + 본문 70KB (일반 API 한도 64KB보다 큼)
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(70000, 7)]);
const REPORT = {
  cid: 'ncs-assessment', title: '교수 화면 권한 확인 누락', cwe: 'CWE-285',
  steps: '1. 학생으로 로그인한다\n2. POST /api/prof/... 요청을 보낸다\n3. 교수 전용 정보가 응답에 나온다',
  impact: '학생이 교수 전용 채점 정보와 다른 학생 답안을 볼 수 있어 성적 데이터의 기밀성이 깨진다.',
  risk: { likelihood: '중', impact: '상', reason: '로그인한 학생이면 누구나 같은 요청으로 재현할 수 있다' }
};

test('CTF 전 과정', async () => {
  const s = client(), p = client(), s2 = client();
  assert.strictEqual((await s('GET', '/api/ctf/challenges')).status, 401);
  await s('POST', '/api/login', { studentId: '20260001' });
  await s2('POST', '/api/login', { studentId: '20260002' });
  const need = await s('GET', '/api/ctf/challenges');
  assert.deepStrictEqual([need.status, need.body.needTeam], [409, true]);
  const team = (await s('POST', '/api/ctf/team/create', { name: '패킷길잡이' })).body;
  assert.match(team.instance, /^http:\/\/127\.0\.0\.1:4001\/$/);
  await s2('POST', '/api/ctf/team/create', { name: '로그헌터' });

  // 문제 목록: 저장소 주소·인스턴스는 보이고, 설명서·결함 목록·플래그 환경 변수는 없다
  const list = await s('GET', '/api/ctf/challenges');
  const c = list.body.challenges[0];
  assert.deepStrictEqual([c.id, c.repoUrl, c.book.chapter], ['ncs-assessment', 'https://github.com/duwkftn/ncs-assessment-server', 13]);
  assert.ok(!/writeup|vulns|flagEnv|secret/.test(JSON.stringify(list.body)));
  assert.strictEqual((await s('GET', '/api/ctf/admin/deploy')).status, 403);
  assert.strictEqual((await s('GET', '/api/ctf/admin/challenges/ncs-assessment/writeup')).status, 403);

  // 관리자: 배포 정보에서 팀별 플래그 환경 변수
  await p('POST', '/api/prof/login', { password: 'prof-test' });
  const dep = (await p('GET', '/api/ctf/admin/deploy')).body;
  const flagOf = (name) => dep.find((d) => d.team === name).targets[0].env[0].split('=')[1];
  const fA = flagOf('패킷길잡이'), fB = flagOf('로그헌터');
  assert.notStrictEqual(fA, fB);
  assert.match((await p('GET', '/api/ctf/admin/challenges/ncs-assessment/writeup')).body.writeup, /비공개 정답 설명서/);

  // 제출: 다른 팀 플래그 → 오답 + 공유 기록, 속도 제한, 정답 → 절반
  const share = await s('POST', '/api/ctf/challenges/ncs-assessment/submit', { flag: fB });
  assert.match(share.body.message, /다른 팀/);
  for (let i = 0; i < 4; i++) await s('POST', '/api/ctf/challenges/ncs-assessment/submit', { flag: 'NCS{guess' + i + '}' });
  const limited = await s('POST', '/api/ctf/challenges/ncs-assessment/submit', { flag: fA });
  assert.strictEqual(limited.status, 429);
  const ok = await s2('POST', '/api/ctf/challenges/ncs-assessment/submit', { flag: fB });
  assert.deepStrictEqual([ok.body.correct, ok.body.points], [true, 150]);

  // 제보 + 증거 이미지 (70KB 본문은 증거 경로에서만 허용)
  const rep = (await s2('POST', '/api/ctf/reports', REPORT)).body;
  assert.strictEqual(rep.statusName, '접수');
  const dataUrl = 'data:image/png;base64,' + png.toString('base64');
  assert.strictEqual((await s2('PUT', `/api/ctf/reports/${rep.id}`, { impact: 'x'.repeat(30), pad: dataUrl })).status, 413, '일반 경로는 64KB 한도');
  const ev = await s2('POST', `/api/ctf/reports/${rep.id}/evidence`, { name: 'shot.png', dataUrl });
  assert.strictEqual(ev.status, 200);
  const eid = ev.body.evidence[0].id;
  const img = await s2('GET', `/api/ctf/evidence/${eid}`);
  assert.strictEqual(img.status, 200);
  assert.strictEqual(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.ok(img.body.equals(png));
  assert.strictEqual((await s('GET', `/api/ctf/evidence/${eid}`)).status, 404, '다른 팀은 볼 수 없다');
  assert.strictEqual((await s('GET', `/api/ctf/reports/${rep.id}`)).status, 404);
  assert.strictEqual((await p('GET', `/api/ctf/evidence/${eid}`)).status, 200, '관리자는 볼 수 있다');

  // 판정 → 전액, 수정 → 재확인 → 방어 점수
  await p('POST', `/api/ctf/admin/reports/${rep.id}/triage`, {});
  const v = await p('POST', `/api/ctf/admin/reports/${rep.id}/verdict`, { verdict: '유효', quality: 9.5 });
  assert.strictEqual(v.body.statusName, '확인됨');
  await s2('POST', `/api/ctf/reports/${rep.id}/fix`, { url: 'https://github.com/example/fork/commit/abc123', summary: '교수 전용 경로에 역할 검사를 추가하고 테스트를 넣음' });
  const done = await p('POST', `/api/ctf/admin/reports/${rep.id}/recheck`, { pass: true, note: '재현 안 됨' });
  assert.strictEqual(done.body.statusName, '종결');
  const sb = (await s('GET', '/api/ctf/scoreboard')).body.teams;
  const lh = sb.find((t) => t.name === '로그헌터');
  assert.deepStrictEqual([lh.rank, lh.attack, lh.report, lh.defense >= 99], [1, 300, 47.5, true]);
  assert.strictEqual((await p('GET', '/api/ctf/admin/overview')).body.shares.length, 1);

  // 13장 기능은 그대로 동작
  assert.strictEqual((await s('GET', '/api/units')).body.length, 3);
});

test('문제 등록 API (관리자)', async () => {
  const p = client();
  await p('POST', '/api/prof/login', { password: 'prof-test' });
  const bad = await p('POST', '/api/ctf/admin/challenges', { id: 'x', title: 't' });
  assert.strictEqual(bad.status, 400);
  const c = await p('POST', '/api/ctf/admin/challenges', { id: 'patch-sim', title: '패치·변경관리 시뮬레이터 v1', unit: '정보보호 관리', chapter: 12, description: '설명', repoUrl: 'https://github.com/duwkftn/patch-change-sim', version: 'v1.0-ctf', writeup: '비공개', flagEnv: 'CTF_FLAG_PATCH' });
  assert.deepStrictEqual([c.status, c.body.published], [200, false]);
  assert.strictEqual((await p('PUT', '/api/ctf/admin/challenges/patch-sim', { published: true })).body.published, true);
});
