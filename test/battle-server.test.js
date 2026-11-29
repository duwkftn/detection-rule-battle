'use strict';
// 룰 배틀 HTTP: 권한, 피드에 라벨 없음, 제출·재채점, 대시보드
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server');
const S = require('../lib/battle/samples');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drb-http-'));
const { server } = createServer({ dataDir: tmp, specPath: path.join(tmp, 'SPEC.md'), password: 'prof-test', log: () => {} });
let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
function client() {
  let cookie = '';
  return async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: Object.assign({ cookie }, body !== undefined ? { 'content-type': 'application/json' } : {}), body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() };
  };
}

test('룰 배틀 전 과정', async () => {
  const s = client(), p = client();
  assert.strictEqual((await s('GET', '/api/battle/state')).status, 401);
  await s('POST', '/api/login', { studentId: '20260001' });
  await p('POST', '/api/prof/login', { password: 'prof-test' });
  assert.match((await s('GET', '/rules.js')).body, /Rules/, '브라우저도 같은 룰 파서를 쓴다');
  assert.strictEqual((await s('POST', '/api/battle/admin/start', { durationMin: 1 })).status, 403);
  assert.strictEqual((await s('GET', '/api/battle/admin/answers')).status, 403);
  assert.strictEqual((await p('POST', '/api/battle/admin/start', { durationMin: 1, seed: 9 })).status, 200);
  await p('POST', '/api/battle/admin/end', {});
  const feed = (await s('GET', '/api/battle/feed?after=0&limit=200')).body;
  assert.strictEqual(feed.total, 235);
  assert.ok(feed.events.every((ev) => ev.raw && !('origin' in ev)));
  const bad = await s('POST', '/api/battle/rules', { text: 'title: x\nsource: web\nwhere: uri ~ "a"' });
  assert.strictEqual(bad.status, 403, '끝난 배틀에는 제출 불가');
  await p('POST', '/api/battle/admin/start', { durationMin: 30, seed: 9 });
  const err = await s('POST', '/api/battle/rules', { text: 'title: x\nsource: web\nwhere: uri ~ "a"' });
  assert.deepStrictEqual([err.status, err.body.errors[0].line], [400, 3]);
  const ok = await s('POST', '/api/battle/rules', { text: S.text('good') });
  assert.deepStrictEqual([ok.status, ok.body.latest.version], [200, 1]);
  const sb = (await s('GET', '/api/battle/scoreboard')).body;
  assert.strictEqual(sb.rows[0].sid, '20260001');
  const dash = await p('GET', '/api/battle/admin/dashboard.md');
  assert.match(dash.body, /학기 대시보드[\s\S]*20260001/);
  assert.match(dash.headers.get('content-disposition'), /attachment/);
});
