'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Rules = require('../lib/battle/rules');
const Corpus = require('../lib/battle/corpus');
const S = require('../lib/battle/samples');
const { createBattle } = require('../lib/battle/core');

const ROOT = path.join(__dirname, '..');
const ch7 = {};
for (const f of ['fw.log', 'auth.log', 'ids.log', 'access.log', 'waf.log']) ch7[f] = fs.readFileSync(path.join(ROOT, 'corpus', 'ch7', f), 'utf8');
const corpus = Corpus.build(ch7);

test('재생 묶음: 6·7장 로그 정규화와 라벨', () => {
  assert.strictEqual(corpus.events.filter((e) => e.origin.startsWith('7장')).length, 57, '7장 샘플 57줄 전부');
  assert.deepStrictEqual(corpus.incidents.filter((i) => i.id.startsWith('C7')).map((i) => i.id).sort(), ['C7-BRUTE', 'C7-BRUTE2', 'C7-FLOOD', 'C7-RECON', 'C7-SQLI', 'C7-TAKEOVER']);
  // 사내 점검 스캐너(10.0.0.5)는 정상 — 7장 history.csv의 오탐 기록과 같다
  assert.ok(corpus.events.filter((e) => e.src_ip === '10.0.0.5').every((e) => !corpus.labels[e.id]));
  // 6장 시나리오 라벨은 원본 결정표(R3·R4 = 정탐)와 같다
  for (const sc of Corpus.genCh6(40, 20261128)) {
    const want = Corpus.decide(sc.rows).verdict === '정탐';
    const ids = corpus.events.filter((e) => e.origin.startsWith(`6장 시나리오 ${sc.id}(`)).map((e) => e.id);
    assert.ok(ids.every((id) => !!corpus.labels[id] === want), `시나리오 ${sc.id}`);
  }
  const sql = corpus.events.find((e) => e.src === 'web' && /UNION SELECT/i.test(e.uri));
  assert.match(sql.uri, /UNION SELECT username,password/, 'URL 디코딩');
});

test('룰 파서: and·or·not, 집계 and, 오류 위치', () => {
  const p = Rules.parse('title: t\nsource: web\nwhere: status in [401, 403] or status >= 500\nwhere: not src_ip startswith "10." and uri contains "a or b"\nthreshold: count >= 3 and distinct src_ip >= 2 and sum bytes >= 100 by dst_ip within 60s');
  assert.deepStrictEqual(p.errors, []);
  const r = p.rules[0];
  assert.strictEqual(r.where[0].length, 2, 'or 두 갈래');
  assert.strictEqual(r.where[1][0].length, 2, 'and 두 조건, 따옴표 안 "or"는 나누지 않음');
  assert.strictEqual(r.where[1][0][1].value, 'a or b');
  assert.deepStrictEqual(r.threshold.aggs.map((a) => a.kind), ['count', 'distinct', 'sum']);
  const bad = Rules.parse('title: x\nsource: web\nwhere: uri ~= "a"\n---\ntitle: y\nsource: waf\nthreshold: sum src_ip >= 3 by dst_ip within 10s\n---\nsource: dns\nwhere: pps contains "1"');
  const msgs = bad.errors.map((e) => `${e.rule}:${e.line}:${e.msg}`).join('\n');
  assert.match(msgs, /^1:3:연산자는/m);
  assert.match(msgs, /^2:7:sum은 숫자 필드에만/m);
  assert.match(msgs, /source는/);
  assert.match(msgs, /title이 없습니다/);
  assert.match(msgs, /contains는 문자열 필드에만/);
});

test('채점: 정탐 ×1 − 오탐 ×2 − 미탐 ×1 − 실행 시간(연산 수/1000)', () => {
  const best = Rules.score(Rules.parse(S.text('best')).rules, corpus);
  assert.deepStrictEqual([best.tp, best.fp, best.fn], [corpus.incidents.length, 0, 0]);
  assert.strictEqual(best.score, Math.round((best.tp - best.runtime) * 10) / 10);
  const noisy = Rules.score(Rules.parse(S.text('noisy')).rules, corpus);
  assert.ok(noisy.fp > 50 && noisy.score < -100, '오탐이 많으면 크게 깎인다');
  assert.strictEqual(noisy.score, Math.round((noisy.tp - 2 * noisy.fp - noisy.fn - noisy.runtime) * 10) / 10);
  // 실행 시간 가중치: 같은 결과라도 조건을 쓸데없이 늘리면 연산 수가 늘어난다
  const lean = Rules.parse('title: s\nsource: web\nwhere: uri contains "union select"').rules;
  const heavy = Rules.parse('title: s\nsource: any\nwhere: src != "x"\nwhere: uri contains "union select"').rules;
  const a = Rules.score(lean, corpus), b = Rules.score(heavy, corpus);
  assert.strictEqual(a.tp, b.tp);
  assert.ok(b.ops > a.ops && b.runtime >= a.runtime);
  // 덩어리 경보(시간 창 하루, 기준 1)는 정상 사건이 섞여 정탐으로 인정되지 않는다
  const lump = Rules.score(Rules.parse('title: 전부\nsource: any\nthreshold: count >= 1 by src within 86400s').rules, corpus);
  assert.ok(lump.fp >= 1);
});

test('재생기: 무작위 순서로 시간에 맞춰 흘리고, 제출하면 즉시 재채점·버전 기록', () => {
  const clock = { t: Date.parse('2026-12-17T10:00:00+09:00') };
  const b = createBattle({ corpus, now: () => clock.t });
  const db = {};
  b.ensure(db);
  assert.strictEqual(b.state(db).released, 0);
  b.control(db, 'start', { durationMin: 20, seed: 7 });
  clock.t += 5 * 60000;
  const quarter = b.releasedIds(db);
  assert.strictEqual(quarter.length, Math.floor(corpus.events.length / 4));
  const sorted = quarter.slice().sort((x, y) => x - y);
  assert.notDeepStrictEqual(quarter, sorted, '원래 시간 순서가 아니라 섞인 순서');
  const v1 = b.submit(db, '20260001', S.text('partial'));
  assert.strictEqual(v1.versions[0].version, 1);
  assert.throws(() => b.submit(db, '20260001', S.text('good')), (e) => e.status === 429);
  assert.throws(() => (clock.t += 6000, b.submit(db, '20260001', 'title: x')), (e) => e.status === 400 && e.extra.errors.length > 0);
  clock.t += 6000;
  const v2 = b.submit(db, '20260001', S.text('best'));
  assert.deepStrictEqual(v2.versions.map((v) => v.version), [2, 1], '오류 제출은 버전이 아님');
  assert.ok(v2.versions[0].score > v2.versions[1].score, '고친 버전 점수가 바로 반영');
  assert.ok(!v2.latest.review, '진행 중에는 놓친 사례를 보여 주지 않는다');
  b.control(db, 'pause');
  const paused = b.state(db).released;
  clock.t += 10 * 60000;
  assert.strictEqual(b.state(db).released, paused, '일시 정지 중에는 흘리지 않는다');
  b.control(db, 'resume');
  clock.t += 20 * 60000;
  assert.strictEqual(b.state(db).status, 'ended');
  assert.strictEqual(b.state(db).released, corpus.events.length);
  // 피드에는 출처(라벨이 드러나는 6장 시나리오 번호)가 없다
  assert.ok(b.feed(db, 0, 200).events.every((e) => !('origin' in e)));
  clock.t += 6000;
  assert.throws(() => b.submit(db, '20260001', S.text('good')), /끝났습니다/);
});

test('점수판 순서와 종료 후 복기', () => {
  const clock = { t: Date.parse('2026-12-17T10:00:00+09:00') };
  const b = createBattle({ corpus, now: () => clock.t });
  const db = {};
  b.control(db, 'start', { durationMin: 10, seed: 3 });
  for (const [sid, set] of [['20260001', 'noisy'], ['20260002', 'best'], ['20260003', 'good']]) b.submit(db, sid, S.text(set));
  clock.t += 11 * 60000;
  const sb = b.scoreboard(db);
  assert.deepStrictEqual(sb.rows.map((r) => r.sid), ['20260002', '20260003', '20260001']);
  const me = b.mine(db, '20260003');
  assert.ok(me.latest.review.missed.length > 0 && me.latest.review.missed[0].name);
  const noisy = b.mine(db, '20260001');
  assert.ok(noisy.latest.review.fpSamples[0].events[0].length > 10, '오탐 경보의 원본 로그 줄');
});

test('학기 대시보드: 룰 배틀 오탐 상위 룰 + CTF 정답률 + 종합 점검 항목별 정답률', () => {
  const { createServer } = require('../server');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drb-'));
  const o = createServer({ dataDir: tmp, specPath: path.join(tmp, 'SPEC.md'), password: 'p', log: () => {} });
  const { seed } = require('../lib/assessment/seed');
  seed(o.core, o.db, { students: 6 });
  o.ctf.createTeam(o.db, '20250103', 'A팀');
  o.ctf.submit(o.db, '20250103', 'ncs-assessment', o.ctf.flagFor(o.db, 'ncs-assessment', 'T001'));
  o.battle.control(o.db, 'start', { durationMin: 1 });
  o.battle.submit(o.db, '20250103', S.text('noisy'));
  const d = o.battle.dashboard(o.db, { assessment: o.core, ctf: o.ctf });
  assert.strictEqual(d.battle.participants[0].top[0].title, 'WAF 경보 전부');
  assert.deepStrictEqual([d.ctf[0].id, d.ctf[0].solves, d.ctf[0].solveRate], ['ncs-assessment', 1, 1]);
  assert.strictEqual(d.assessment.length, 3);
  assert.ok(d.assessment[0].items.every((i) => i.n === 6 || i.type === 'essay'));
  const md = o.battle.dashboardMarkdown(o.db, { assessment: o.core, ctf: o.ctf });
  assert.match(md, /## 1\. 탐지 룰 배틀[\s\S]*## 2\. CTF[\s\S]*## 3\. 종합 점검/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
