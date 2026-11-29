'use strict';
// 서버 전 과정: 로그인 → 풀이 → 임시 저장 → 제출 → 채점 → 결과 → 교수 확정 → 통계 → SPEC.md 반영
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server');
const { createCore, emptyDb } = require('../lib/assessment/core');
const { loadBank } = require('../lib/assessment/bank');
const { seed } = require('../lib/assessment/seed');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncs-'));
const specPath = path.join(tmp, 'SPEC.md');
fs.writeFileSync(specPath, '# SPEC\n\n본문\n');
const { server } = createServer({ dataDir: tmp, specPath, password: 'pw-test', log: () => {} });
let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  return async (method, p, body, headers) => {
    const r = await fetch(base + p, {
      method, headers: Object.assign({ cookie }, body !== undefined ? { 'content-type': 'application/json' } : {}, headers || {}),
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() };
  };
}

const bank = loadBank(path.join(__dirname, '..'));
const unit = bank.units.find((u) => u.id === 'net-sec-ops');

test('정적 파일만 내보내고 문항·데이터 파일은 막는다', async () => {
  const c = client();
  assert.strictEqual((await c('GET', '/')).status, 200);
  const r = await c('GET', '/app.js');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  for (const p of ['/items/net-sec-ops.json', '/../items/net-sec-ops.json', '/%2e%2e/items/net-sec-ops.json', '/data/db.json', '/server.js', '/SPEC.md']) {
    assert.strictEqual((await c('GET', p)).status, 404, p);
  }
});

test('로그인 전에는 API가 401, 학번 형식이 틀리면 400', async () => {
  const c = client();
  assert.strictEqual((await c('GET', '/api/units')).status, 401);
  assert.strictEqual((await c('POST', '/api/login', { studentId: 'abc' })).status, 400);
});

test('JSON이 아니거나 출처가 다른 변경 요청은 거부(CSRF)', async () => {
  const c = client();
  const r1 = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"studentId":"20260001"}' });
  assert.strictEqual(r1.status, 415);
  const r2 = await c('POST', '/api/login', { studentId: '20260001' }, { origin: 'http://evil.example' });
  assert.strictEqual(r2.status, 403);
});

test('학생 흐름과 교수 채점', async () => {
  const s = client();
  assert.strictEqual((await s('POST', '/api/login', { studentId: '20260001' })).status, 200);
  const cookieFlags = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"studentId":"20260009"}' })).headers.get('set-cookie');
  assert.match(cookieFlags, /HttpOnly/); assert.match(cookieFlags, /SameSite=Strict/);

  // 1) 문항에는 정답·동의어·루브릭·해설이 없다
  const u = await s('GET', '/api/units/net-sec-ops');
  assert.strictEqual(u.status, 200);
  const txt = JSON.stringify(u.body);
  for (const k of ['"answer"', '"synonyms"', '"rubric"', '"explain"', '"modelAnswer"', '"keywords"']) assert.ok(!txt.includes(k), k);
  for (const it of unit.items.filter((i) => i.type === 'blank')) for (const b of it.blanks) {
    if (!it.prompt.includes(b.answer)) assert.ok(!txt.includes(`"${b.answer}"`), b.answer);
  }

  // 2) 임시 저장 → 다시 열면 복원, 알 수 없는 키는 버린다
  const answers = {
    'NW-01': { b1: 'Shadowing' }, 'NW-02': { b1: '기본 거부', b2: '기본 허용' }, 'NW-03': { b1: '인라인', b2: '바이패스' },
    'NW-04': { b1: 'dmz' }, 'NW-05': { b1: '전송' },
    'NW-06': '적중이 0건인 미사용 규칙은 담당자 확인 후 삭제한다. 섀도잉 규칙은 순서를 바꾼다. any 허용은 최소 권한으로 좁힌다. 승인 이력을 본다.',
    'NW-07': '설정 백업 후 테스트한다.', hacker: 'x'
  };
  const d = await s('PUT', '/api/drafts/net-sec-ops', { answers });
  assert.strictEqual(d.status, 200);
  const again = await s('GET', '/api/units/net-sec-ops');
  assert.strictEqual(again.body.draft['NW-01'].b1, 'Shadowing');
  assert.ok(!('hacker' in again.body.draft));
  assert.strictEqual((await s('GET', '/api/units')).body.find((x) => x.id === 'net-sec-ops').status, 'draft');

  // 3) 제출 → 빈칸 자동 채점, 서술형은 대기
  const sub = await s('POST', '/api/submit/net-sec-ops', { answers });
  assert.strictEqual(sub.status, 200);
  const r = sub.body;
  const byId = Object.fromEntries(r.items.map((i) => [i.id, i]));
  assert.strictEqual(byId['NW-01'].status, 'correct');
  assert.strictEqual(byId['NW-02'].status, 'partial');
  assert.strictEqual(byId['NW-05'].status, 'wrong');
  assert.strictEqual(byId['NW-06'].status, 'pending');
  assert.strictEqual(r.totals.score, 2 + 2 + 4 + 2 + 0);
  assert.strictEqual(r.totals.pendingMax, 20);
  assert.deepStrictEqual(r.wrongNote, ['NW-02', 'NW-05']);
  assert.ok(byId['NW-05'].refs.module.page > 0 && byId['NW-05'].refs.book.chapterTitle);
  assert.strictEqual((await s('POST', '/api/submit/net-sec-ops', { answers })).status, 409);
  assert.strictEqual((await s('PUT', '/api/drafts/net-sec-ops', { answers })).status, 409);

  const note = await s('GET', '/api/results/net-sec-ops/note.md');
  assert.match(note.headers.get('content-disposition'), /attachment/);
  assert.match(note.body, /오답 노트 — 네트워크 보안 운영/);
  assert.match(note.body, /정답 「터널」/);

  // 4) 학생은 교수 API에 접근할 수 없다
  assert.strictEqual((await s('GET', '/api/prof/submissions')).status, 403);

  // 5) 교수: 비밀번호 확인 → 대기 목록 → 초안 확인 → 확정
  const p = client();
  assert.strictEqual((await p('POST', '/api/prof/login', { password: 'wrong' })).status, 401);
  assert.strictEqual((await p('POST', '/api/prof/login', { password: 'pw-test' })).status, 200);
  const q = await p('GET', '/api/prof/submissions?pending=1');
  assert.strictEqual(q.body.length, 1);
  const g = await p('GET', '/api/prof/submissions/' + q.body[0].id);
  const e6 = g.body.essays.find((e) => e.id === 'NW-06');
  assert.strictEqual(e6.draft.draft, 10);
  const e7 = g.body.essays.find((e) => e.id === 'NW-07');
  assert.ok(e7.draft.short, 'NW-07은 최소 글자 수 미달');
  assert.strictEqual((await p('POST', `/api/prof/submissions/${q.body[0].id}/confirm`, { itemId: 'NW-06', scores: { c1: 9, c2: 3, c3: 2, c4: 2 } })).status, 400);
  await p('POST', `/api/prof/submissions/${q.body[0].id}/confirm`, { itemId: 'NW-06', scores: { c1: 3, c2: 3, c3: 2, c4: 1.5 }, comment: '승인 절차를 구체적으로' });
  const fin = await p('POST', `/api/prof/submissions/${q.body[0].id}/confirm`, { itemId: 'NW-07', scores: { c1: 1, c2: 0, c3: 1, c4: 0, c5: 0 } });
  assert.strictEqual(fin.body.status, 'final');

  const r2 = (await s('GET', '/api/results/net-sec-ops')).body;
  assert.strictEqual(r2.totals.final, true);
  assert.strictEqual(r2.totals.score, 10 + 9.5 + 2);
  const n6 = r2.items.find((i) => i.id === 'NW-06');
  assert.strictEqual(n6.comment, '승인 절차를 구체적으로');
  assert.ok(r2.wrongNote.includes('NW-07'));

  // 6) 통계와 SPEC.md 반영 (응답 1건이므로 최소 응답 1로)
  const st = await p('GET', '/api/prof/stats/net-sec-ops');
  assert.strictEqual(st.body.items.find((i) => i.id === 'NW-05').rate, 0);
  const sp = await p('POST', '/api/prof/spec', { threshold: 0.6, minN: 1, semester: '2027학년도 1학기', write: true });
  assert.strictEqual(sp.body.written, true);
  const spec = fs.readFileSync(specPath, 'utf8');
  assert.match(spec, /^# SPEC\n\n본문/);
  assert.match(spec, /\| NW-05 \|/);
  // 두 번 써도 자동 구역은 하나
  await p('POST', '/api/prof/spec', { minN: 1, write: true });
  assert.strictEqual(fs.readFileSync(specPath, 'utf8').split('AUTO:LOW-ACCURACY BEGIN').length, 2);

  const csv = await p('GET', '/api/prof/scores.csv');
  assert.match(csv.body, /20260001/);

  // 7) 다시 시작해도 데이터가 남는다
  assert.ok(fs.existsSync(path.join(tmp, 'db.json')));
});

test('통계: 가상 학생 24명으로 정답률·변별도·SPEC 반영안 계산', () => {
  const core = createCore(bank, { now: () => '2026-11-29T00:00:00.000Z' });
  const db = emptyDb();
  seed(core, db, {});
  assert.strictEqual(db.submissions.length, 24 * bank.units.length);
  const st = core.stats(db, 'incident-response');
  assert.strictEqual(st.groupSize, 6);
  for (const it of st.items) {
    assert.ok(it.rate >= 0 && it.rate <= 1);
    assert.ok(it.discrimination == null || (it.discrimination >= -1 && it.discrimination <= 1));
  }
  const ir02 = st.items.find((i) => i.id === 'IR-02');
  assert.ok(ir02.blanks[0].topWrong.length > 0);
  const sec = core.specSection(db, { threshold: 0.6, minN: 3 });
  assert.ok(sec.count >= 1);
  assert.match(sec.markdown, /AUTO:LOW-ACCURACY BEGIN[\s\S]*AUTO:LOW-ACCURACY END/);
  // 같은 seed면 같은 결과
  const db2 = emptyDb(); seed(core, db2, {});
  assert.deepStrictEqual(core.stats(db2, 'incident-response'), st);
});
