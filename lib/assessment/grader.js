// 채점기: 빈칸형 자동 채점(정답 키워드·동의어), 서술형 루브릭 초안 점수
// node(require)와 브라우저(window.Grader) 양쪽에서 쓴다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Grader = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 비교 전에 지우는 문자: 공백, 문장부호, 경로 구분자 등 (SPEC.md §3.1)
  const STRIP = /[\s 　·・ㆍ.,;:!?'"`~()[\]{}<>\-_/\\|+*=@#$%^&]/g;
  // 답 끝에 붙은 조사·서술어. 떼어 낸 결과가 정답 키와 똑같을 때만 인정한다.
  const TAILS = ['입니다', '이다', '이며', '이고', '으로', '임', '다', '은', '는', '이', '가', '을', '를', '의', '로'];

  function norm(s) {
    return String(s == null ? '' : s).normalize('NFKC').toLowerCase().replace(STRIP, '');
  }

  function variants(n) {
    const v = [n];
    for (const t of TAILS) if (n.length > t.length && n.endsWith(t)) v.push(n.slice(0, -t.length));
    return v;
  }

  function matchBlank(given, blank) {
    const g = norm(given);
    if (!g) return { ok: false, matched: null };
    const vs = variants(g);
    const keys = [blank.answer].concat(blank.synonyms || []);
    for (const k of keys) if (vs.includes(norm(k))) return { ok: true, matched: k };
    return { ok: false, matched: null };
  }

  function itemMax(item) {
    if (item.type === 'blank') return item.blanks.reduce((a, b) => a + b.points, 0);
    return item.rubric.reduce((a, c) => a + c.points, 0);
  }

  function gradeBlankItem(item, resp) {
    resp = resp && typeof resp === 'object' ? resp : {};
    const blanks = item.blanks.map((b) => {
      const given = typeof resp[b.id] === 'string' ? resp[b.id] : '';
      const m = matchBlank(given, b);
      return { id: b.id, given, ok: m.ok, matched: m.matched, answer: b.answer, score: m.ok ? b.points : 0, max: b.points };
    });
    const score = blanks.reduce((a, b) => a + b.score, 0);
    const max = itemMax(item);
    return { itemId: item.id, type: 'blank', score, max, blanks };
  }

  // 루브릭 기준 하나 = 키워드 묶음 여러 개. 묶음 안의 표현 중 하나라도 답에 들어 있으면 그 묶음 충족.
  // match:"all"(기본) → 모든 묶음 충족 시 만점, 절반 이상 충족 시 배점의 절반(내림). match:"any" → 하나만 충족해도 만점.
  function draftEssay(item, text) {
    text = typeof text === 'string' ? text : '';
    const n = norm(text);
    const chars = text.replace(/\s/g, '').length;
    const short = chars < (item.minChars || 0);
    const criteria = item.rubric.map((c) => {
      const groups = c.keywords.map((alts) => {
        const hit = alts.find((a) => norm(a) && n.includes(norm(a)));
        return { alts, hit: hit || null };
      });
      const hits = groups.filter((g) => g.hit).length;
      const need = c.match === 'any' ? 1 : groups.length;
      let score = 0;
      if (hits >= need) score = c.points;
      else if (c.match !== 'any' && groups.length > 1 && hits * 2 >= groups.length) score = Math.floor(c.points / 2);
      if (short) score = 0;
      return { id: c.id, desc: c.desc, points: c.points, score, hits, need, groups };
    });
    return {
      itemId: item.id, type: 'essay', chars, short,
      draft: criteria.reduce((a, c) => a + c.score, 0),
      max: itemMax(item), criteria
    };
  }

  // 문항 파일 형식 검사. 오류 문장 배열을 돌려준다(비어 있으면 정상).
  function validateUnit(u, file) {
    const e = [];
    const at = (m) => e.push((file ? file + ': ' : '') + m);
    if (!u || typeof u !== 'object') { at('객체가 아님'); return e; }
    if (!/^[a-z0-9-]+$/.test(u.id || '')) at('id는 영문 소문자·숫자·하이픈');
    if (!u.name) at('name 없음');
    if (!u.module || !u.module.title) at('module.title 없음');
    if (!Array.isArray(u.items) || !u.items.length) { at('items 없음'); return e; }
    const seen = new Set();
    for (const it of u.items) {
      const w = (m) => at(`${it.id || '?'}: ${m}`);
      if (!it.id) w('id 없음');
      if (seen.has(it.id)) w('id 중복');
      seen.add(it.id);
      if (!it.prompt) w('prompt 없음');
      if (!it.refs || !Number.isInteger(it.refs.modulePage)) w('refs.modulePage(정수) 없음');
      if (!it.refs || it.refs.chapter == null) w('refs.chapter 없음');
      if (it.type === 'blank') {
        if (!Array.isArray(it.blanks) || !it.blanks.length) { w('blanks 없음'); continue; }
        for (const b of it.blanks) {
          if (!b.id || !b.answer) w('빈칸 id/answer 없음');
          if (!(b.points > 0)) w(`${b.id}: points는 양수`);
          if (!String(it.prompt).includes('{{' + b.id + '}}')) w(`prompt에 {{${b.id}}} 자리가 없음`);
        }
      } else if (it.type === 'essay') {
        if (!Array.isArray(it.rubric) || !it.rubric.length) { w('rubric 없음'); continue; }
        const cs = new Set();
        for (const c of it.rubric) {
          if (!c.id || cs.has(c.id)) w('루브릭 id 없음/중복');
          cs.add(c.id);
          if (!(c.points > 0)) w(`${c.id}: points는 양수`);
          if (!Array.isArray(c.keywords) || !c.keywords.length || !c.keywords.every((g) => Array.isArray(g) && g.length)) w(`${c.id}: keywords는 [[표현,…],…]`);
        }
        if (!it.modelAnswer) w('modelAnswer 없음');
      } else w('type은 blank 또는 essay');
    }
    return e;
  }

  return { norm, matchBlank, itemMax, gradeBlankItem, draftEssay, validateUnit };
});
