'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const G = require('../lib/assessment/grader');
const { loadBank } = require('../lib/assessment/bank');

const blank = { id: 'T1', type: 'blank', prompt: '{{b1}} {{b2}}', blanks: [
  { id: 'b1', answer: '기본 거부', synonyms: ['default deny'], points: 2 },
  { id: 'b2', answer: '/etc/shadow', synonyms: ['shadow'], points: 3 }
] };

test('정규화: 공백·대소문자·문장부호·전각 문자를 무시', () => {
  assert.strictEqual(G.norm(' Default-Deny '), 'defaultdeny');
  assert.strictEqual(G.norm('ＤＭＺ'), 'dmz');
  assert.strictEqual(G.norm('/etc/shadow'), 'etcshadow');
});

test('빈칸: 정답·동의어·조사 붙은 답 인정, 오답·무응답 0점', () => {
  const r = G.gradeBlankItem(blank, { b1: 'DEFAULT  deny', b2: 'shadow' });
  assert.strictEqual(r.score, 5);
  assert.strictEqual(G.gradeBlankItem(blank, { b1: '기본거부이다', b2: '/etc/shadow' }).score, 5);
  assert.strictEqual(G.gradeBlankItem(blank, { b1: '기본 허용', b2: '' }).score, 0);
  const half = G.gradeBlankItem(blank, { b1: '기본 거부' });
  assert.deepStrictEqual([half.score, half.max], [2, 5]);
  assert.strictEqual(half.blanks[0].matched, '기본 거부');
});

test('빈칸: 정답을 포함하기만 한 답은 인정하지 않는다', () => {
  assert.strictEqual(G.matchBlank('기본 거부 아님', blank.blanks[0]).ok, false);
  assert.strictEqual(G.matchBlank('shadowing', blank.blanks[1]).ok, false);
});

const essay = { id: 'E1', type: 'essay', prompt: 'p', minChars: 10, modelAnswer: 'm', rubric: [
  { id: 'c1', desc: '백업', points: 2, keywords: [['백업', 'backup']] },
  { id: 'c2', desc: '롤백 기준', points: 3, keywords: [['롤백', '원복'], ['기준', '조건']] },
  { id: 'c3', desc: '공지', points: 2, keywords: [['공지'], ['승인']], match: 'any' }
] };

test('서술형 초안: 묶음 전부 → 만점, 절반 이상 → 절반(내림), any → 하나면 만점', () => {
  const d = G.draftEssay(essay, '먼저 설정을 백업하고, 실패하면 롤백한다. 작업은 승인을 받는다.');
  assert.deepStrictEqual(d.criteria.map((c) => c.score), [2, 1, 2]);
  assert.strictEqual(d.draft, 5);
  assert.strictEqual(d.max, 7);
  assert.strictEqual(d.criteria[1].groups[0].hit, '롤백');
  assert.strictEqual(d.criteria[1].groups[1].hit, null);
});

test('서술형 초안: 최소 글자 수 미달이면 0점 + 표시', () => {
  const d = G.draftEssay(essay, '백업 롤백');
  assert.strictEqual(d.short, true);
  assert.strictEqual(d.draft, 0);
});

test('문항 파일 형식 검사가 오류를 잡는다', () => {
  const bad = { id: 'x', name: 'n', module: { title: 't' }, items: [{ id: 'A', type: 'blank', prompt: '{{b1}}', blanks: [{ id: 'b2', answer: 'a', points: 1 }], refs: { modulePage: 1, chapter: 1 } }] };
  const e = G.validateUnit(bad);
  assert.ok(e.some((m) => m.includes('{{b2}}')));
});

test('items/*.json 과 book.json 이 모두 형식에 맞다', () => {
  const bank = loadBank(path.join(__dirname, '..'));
  assert.deepStrictEqual(bank.errors, []);
  assert.ok(bank.units.length >= 3);
  for (const u of bank.units) for (const it of u.items) {
    if (it.type === 'essay') {
      // 모범 답안은 자기 루브릭 초안에서 만점이어야 한다 (키워드 설계 점검)
      const d = G.draftEssay(it, it.modelAnswer);
      assert.strictEqual(d.draft, d.max, `${it.id} 모범 답안 초안 ${d.draft}/${d.max}: ${d.criteria.filter((c) => c.score < c.points).map((c) => c.id)}`);
    } else {
      for (const b of it.blanks) for (const k of [b.answer].concat(b.synonyms || [])) assert.ok(G.matchBlank(k, b).ok, `${it.id}.${b.id} ${k}`);
    }
  }
});
