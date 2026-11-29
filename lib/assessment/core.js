// 업무 로직: 풀이·임시 저장·제출·채점·결과·오답 노트·교수 채점·정답률 통계·SPEC 반영안
// 저장소(파일·localStorage)와 HTTP를 모르는 순수 로직. 서버(server.js)와 데모(demo/shim.js)가 같이 쓴다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./grader'));
  else root.Core = factory(root.Grader);
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  const SPEC_BEGIN = '<!-- AUTO:LOW-ACCURACY BEGIN -->';
  const SPEC_END = '<!-- AUTO:LOW-ACCURACY END -->';

  function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }
  function emptyDb() { return { version: 1, seq: 0, drafts: {}, submissions: [] }; }
  // 받침 유무에 따라 이/가 (한글이 아니면 "이(가)")
  function iga(w) { const ch = String(w).trim().slice(-1); const k = ch.charCodeAt(0) - 0xac00; return k >= 0 && k < 11172 ? (k % 28 ? '이' : '가') : '이(가)'; }
  const pct = (x) => (x == null ? '-' : Math.round(x * 100) + '%');

  function createCore(bank, opts) {
    opts = opts || {};
    const now = opts.now || (() => new Date().toISOString());
    const book = bank.book || { title: '', chapters: {} };
    const byId = {};
    for (const u of bank.units) byId[u.id] = u;

    function unitOf(id) { const u = byId[id]; if (!u) throw httpErr(404, '능력단위를 찾을 수 없습니다'); return u; }
    function itemOf(u, id) { return u.items.find((i) => i.id === id); }
    const dkey = (sid, unit) => sid + '|' + unit;
    const subOf = (db, sid, unit) => db.submissions.find((s) => s.sid === sid && s.unit === unit);
    const unitMax = (u) => u.items.reduce((a, i) => a + G.itemMax(i), 0);
    const essays = (u) => u.items.filter((i) => i.type === 'essay');

    // 학생에게 내보내는 문항: 정답·동의어·배점 세부·루브릭·해설을 뺀다.
    function publicItem(it) {
      const o = { id: it.id, type: it.type, prompt: it.prompt, points: G.itemMax(it) };
      if (it.type === 'blank') o.blanks = it.blanks.map((b) => ({ id: b.id }));
      else { o.minChars = it.minChars || 0; o.maxChars = it.maxChars || 1500; }
      return o;
    }

    function cleanAnswers(u, answers) {
      answers = answers && typeof answers === 'object' ? answers : {};
      const out = {};
      for (const it of u.items) {
        const a = answers[it.id];
        if (it.type === 'blank') {
          const o = {};
          for (const b of it.blanks) {
            const v = a && typeof a === 'object' ? a[b.id] : undefined;
            o[b.id] = typeof v === 'string' ? v.slice(0, 200) : '';
          }
          out[it.id] = o;
        } else out[it.id] = typeof a === 'string' ? a.slice(0, it.maxChars || 1500) : '';
      }
      return out;
    }

    function refsOf(u, it) {
      const ch = book.chapters && book.chapters[String(it.refs.chapter)];
      return {
        module: { title: u.module.title, page: it.refs.modulePage, url: u.module.url || null },
        book: { title: book.title, author: book.author || '', chapter: it.refs.chapter, chapterTitle: ch ? ch.title : '', page: ch && ch.page ? ch.page : null, url: ch && ch.url ? ch.url : null }
      };
    }

    // 제출 한 건의 문항별 점수 (서술형은 확정된 것만 점수, 아니면 null)
    function itemScore(sub, it) {
      if (it.type === 'blank') return sub.graded[it.id].score;
      const f = sub.final[it.id];
      return f ? f.score : null;
    }
    function totals(u, sub) {
      let score = 0, pendingMax = 0;
      for (const it of u.items) {
        const s = itemScore(sub, it);
        if (s == null) pendingMax += G.itemMax(it); else score += s;
      }
      return { score, max: unitMax(u), pendingMax, final: pendingMax === 0 };
    }

    // ── 학생 ────────────────────────────────────────────
    function listUnits(db, sid) {
      return bank.units.map((u) => {
        const s = subOf(db, sid, u.id);
        const d = db.drafts[dkey(sid, u.id)];
        return {
          id: u.id, name: u.name, itemCount: u.items.length, max: unitMax(u),
          status: s ? (s.status === 'final' ? 'graded' : 'submitted') : d ? 'draft' : 'none',
          savedAt: d ? d.savedAt : null,
          total: s ? totals(u, s) : null
        };
      });
    }

    function getUnit(db, sid, id) {
      const u = unitOf(id);
      const d = db.drafts[dkey(sid, id)];
      return {
        id: u.id, name: u.name, max: unitMax(u),
        items: u.items.map(publicItem),
        draft: d ? d.answers : null, savedAt: d ? d.savedAt : null,
        submitted: !!subOf(db, sid, id)
      };
    }

    function saveDraft(db, sid, id, answers) {
      const u = unitOf(id);
      if (subOf(db, sid, id)) throw httpErr(409, '이미 제출했습니다');
      const savedAt = now();
      db.drafts[dkey(sid, id)] = { answers: cleanAnswers(u, answers), savedAt };
      return { savedAt };
    }

    function submit(db, sid, id, answers) {
      const u = unitOf(id);
      if (subOf(db, sid, id)) throw httpErr(409, '이미 제출했습니다');
      const ans = cleanAnswers(u, answers);
      const graded = {};
      for (const it of u.items) graded[it.id] = it.type === 'blank' ? G.gradeBlankItem(it, ans[it.id]) : G.draftEssay(it, ans[it.id]);
      const sub = {
        id: 'S' + String(++db.seq).padStart(4, '0'), sid, unit: id, answers: ans,
        submittedAt: now(), graded, final: {},
        status: essays(u).length ? 'pending' : 'final'
      };
      db.submissions.push(sub);
      delete db.drafts[dkey(sid, id)];
      return result(db, sid, id);
    }

    function result(db, sid, id) {
      const u = unitOf(id);
      const sub = subOf(db, sid, id);
      if (!sub) throw httpErr(404, '제출 기록이 없습니다');
      const items = u.items.map((it, idx) => {
        const max = G.itemMax(it);
        const score = itemScore(sub, it);
        const o = { no: idx + 1, id: it.id, type: it.type, prompt: it.prompt, max, score, explain: it.explain || '', refs: refsOf(u, it) };
        if (it.type === 'blank') {
          o.blanks = sub.graded[it.id].blanks.map((b) => ({ id: b.id, given: b.given, ok: b.ok, answer: b.answer, synonyms: (it.blanks.find((x) => x.id === b.id).synonyms || []).slice(0, 4) }));
        } else {
          o.given = sub.answers[it.id];
          o.modelAnswer = it.modelAnswer;
          const f = sub.final[it.id];
          if (f) {
            o.comment = f.comment || '';
            o.criteria = it.rubric.map((c) => ({ desc: c.desc, points: c.points, score: f.criteria[c.id] }));
          } else o.rubric = it.rubric.map((c) => ({ desc: c.desc, points: c.points }));
        }
        o.status = score == null ? 'pending' : score === max ? 'correct' : score === 0 ? 'wrong' : 'partial';
        return o;
      });
      return {
        unit: { id: u.id, name: u.name }, submissionId: sub.id, submittedAt: sub.submittedAt,
        totals: totals(u, sub), items,
        wrongNote: items.filter((i) => i.status === 'wrong' || i.status === 'partial').map((i) => i.id)
      };
    }

    function noteMarkdown(db, sid, id) {
      const r = result(db, sid, id);
      const L = [];
      L.push(`# 오답 노트 — ${r.unit.name}`, '');
      L.push(`- 학번: ${sid}`, `- 제출: ${r.submittedAt}`, `- 점수: ${r.totals.score} / ${r.totals.max}${r.totals.final ? '' : ` (서술형 ${r.totals.pendingMax}점 확정 대기)`}`, '');
      const wrong = r.items.filter((i) => r.wrongNote.includes(i.id));
      if (!wrong.length) L.push('틀린 항목이 없습니다.', '');
      for (const i of wrong) {
        L.push(`## ${i.no}. ${i.id} (${i.score} / ${i.max})`, '', i.prompt.replace(/\{\{(\w+)\}\}/g, '( $1 )'), '');
        if (i.type === 'blank') {
          for (const b of i.blanks) L.push(`- ${b.id}: 내 답 「${b.given || '(무응답)'}」 → 정답 「${b.answer}」${b.ok ? ' ✔' : ''}`);
        } else {
          L.push('**내 답**', '', '> ' + (i.given || '(무응답)').replace(/\n/g, '\n> '), '', '**루브릭**', '');
          for (const c of i.criteria || i.rubric) L.push(`- ${c.desc}: ${c.score != null ? c.score : '-'} / ${c.points}`);
          if (i.comment) L.push('', `교수 의견: ${i.comment}`);
          L.push('', '**모범 답안**', '', i.modelAnswer);
        }
        L.push('', `해설: ${i.explain}`, '');
        L.push(`복습: ${i.refs.module.title} p.${i.refs.module.page} · 『${i.refs.book.title}』 ${i.refs.book.chapter}장 ${i.refs.book.chapterTitle}${i.refs.book.page ? ` (p.${i.refs.book.page})` : ''}${i.refs.book.url ? ` — 실습 도구: ${i.refs.book.url}` : ''}`, '');
      }
      return L.join('\n');
    }

    // ── 교수 ────────────────────────────────────────────
    function summary(s) {
      const u = unitOf(s.unit);
      const pending = essays(u).filter((it) => !s.final[it.id]).map((it) => it.id);
      return { id: s.id, sid: s.sid, unit: s.unit, unitName: u.name, submittedAt: s.submittedAt, status: s.status, pending, total: totals(u, s) };
    }
    function listSubmissions(db, filter) {
      let list = db.submissions;
      if (filter && filter.unit) list = list.filter((s) => s.unit === filter.unit);
      if (filter && filter.pending) list = list.filter((s) => s.status === 'pending');
      return list.map(summary);
    }

    function getSubmission(db, id) {
      const s = db.submissions.find((x) => x.id === id);
      if (!s) throw httpErr(404, '제출을 찾을 수 없습니다');
      const u = unitOf(s.unit);
      return Object.assign(summary(s), {
        essays: essays(u).map((it) => ({
          id: it.id, prompt: it.prompt, max: G.itemMax(it), modelAnswer: it.modelAnswer,
          answer: s.answers[it.id], draft: s.graded[it.id], final: s.final[it.id] || null
        })),
        blanks: u.items.filter((i) => i.type === 'blank').map((it) => ({ id: it.id, score: s.graded[it.id].score, max: G.itemMax(it) }))
      });
    }

    function confirm(db, id, itemId, input, by) {
      const s = db.submissions.find((x) => x.id === id);
      if (!s) throw httpErr(404, '제출을 찾을 수 없습니다');
      const u = unitOf(s.unit);
      const it = itemOf(u, itemId);
      if (!it || it.type !== 'essay') throw httpErr(400, '서술형 항목이 아닙니다');
      const scores = (input && input.scores) || {};
      const criteria = {};
      let score = 0;
      for (const c of it.rubric) {
        const v = Number(scores[c.id]);
        if (!Number.isFinite(v) || v < 0 || v > c.points || Math.round(v * 2) !== v * 2) throw httpErr(400, `${c.id} 점수는 0~${c.points} (0.5 단위)`);
        criteria[c.id] = v;
        score += v;
      }
      const comment = typeof input.comment === 'string' ? input.comment.slice(0, 500) : '';
      s.final[itemId] = { criteria, score, comment, by: by || 'prof', at: now(), draft: s.graded[itemId].draft };
      s.status = essays(u).every((e) => s.final[e.id]) ? 'final' : 'pending';
      return getSubmission(db, id);
    }

    // 항목 분석: 정답률(난이도 지수 p)과 변별도 D (상·하위 27% 집단 정답률 차) — SPEC.md §5
    function stats(db, unitId) {
      const u = unitOf(unitId);
      const subs = db.submissions.filter((s) => s.unit === unitId);
      // 학생별 총점 비율(확정된 점수 기준)로 상·하위 집단을 나눈다
      const ranked = subs.map((s) => { const t = totals(u, s); const m = t.max - t.pendingMax; return { s, r: m ? t.score / m : 0 }; })
        .sort((a, b) => b.r - a.r);
      const g = Math.round(ranked.length * 0.27);
      const upper = new Set(ranked.slice(0, g).map((x) => x.s.id));
      const lower = new Set(ranked.slice(ranked.length - g).map((x) => x.s.id));

      const items = u.items.map((it, idx) => {
        const max = G.itemMax(it);
        const scored = subs.map((s) => ({ s, v: itemScore(s, it) })).filter((x) => x.v != null);
        const n = scored.length;
        const rate = n ? scored.reduce((a, x) => a + x.v / max, 0) / n : null;
        const mean = (set) => { const xs = scored.filter((x) => set.has(x.s.id)); return xs.length ? xs.reduce((a, x) => a + x.v / max, 0) / xs.length : null; };
        const pu = mean(upper), pl = mean(lower);
        const o = {
          no: idx + 1, id: it.id, type: it.type, prompt: it.prompt, max, n, rate,
          pending: subs.length - n,
          discrimination: g >= 3 && pu != null && pl != null ? pu - pl : null,
          refs: refsOf(u, it)
        };
        if (it.type === 'blank') {
          o.blanks = it.blanks.map((b) => {
            const wrong = {};
            let ok = 0;
            for (const x of scored) {
              const r = x.s.graded[it.id].blanks.find((y) => y.id === b.id);
              if (r.ok) ok++;
              else { const k = r.given.trim() || '(무응답)'; wrong[k] = (wrong[k] || 0) + 1; }
            }
            const top = Object.entries(wrong).sort((a, c) => c[1] - a[1]).slice(0, 3).map(([text, count]) => ({ text, count }));
            return { id: b.id, answer: b.answer, rate: n ? ok / n : null, wrongCount: n - ok, topWrong: top };
          });
        } else {
          o.criteria = it.rubric.map((c) => {
            const xs = scored.map((x) => x.s.final[it.id].criteria[c.id] / c.points);
            return { id: c.id, desc: c.desc, rate: xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null };
          });
          const drafts = scored.map((x) => Math.abs(x.s.final[it.id].score - x.s.final[it.id].draft));
          o.draftGap = drafts.length ? drafts.reduce((a, v) => a + v, 0) / drafts.length : null;
        }
        return o;
      });
      return { unit: { id: u.id, name: u.name }, submissions: subs.length, groupSize: g, items };
    }

    function lowItems(db, opt) {
      const threshold = opt.threshold != null ? opt.threshold : 0.6;
      const minN = opt.minN != null ? opt.minN : 3;
      const out = [];
      for (const u of bank.units) {
        const st = stats(db, u.id);
        for (const it of st.items) if (it.n >= minN && it.rate != null && it.rate < threshold) out.push({ unit: u, it });
      }
      return { threshold, minN, list: out };
    }

    function suggestion(it) {
      if (it.type === 'blank') {
        const b = it.blanks.slice().sort((a, c) => (a.rate == null ? 1 : a.rate) - (c.rate == null ? 1 : c.rate))[0];
        const top = b.topWrong[0];
        if (top && top.text !== '(무응답)' && b.wrongCount && top.count / b.wrongCount >= 0.3)
          return `오답 「${top.text}」${iga(top.text)} 오답의 ${Math.round(top.count / b.wrongCount * 100)}% → 동의어로 인정할지 검토하고, 아니라면 둘의 차이를 학습모듈 p.${it.refs.module.page} 수업에서 보강`;
        if (top && top.text === '(무응답)' && b.wrongCount && top.count / b.wrongCount >= 0.5)
          return `무응답이 많음 → 용어 자체를 다루지 않았을 가능성. 학습모듈 p.${it.refs.module.page} 진도·수업 범위 확인`;
        return `빈칸 위치·문항 표현 재검토, 학습모듈 p.${it.refs.module.page} 보강`;
      }
      const c = it.criteria.slice().sort((a, b) => a.rate - b.rate)[0];
      return `루브릭 「${c.desc}」 충족률 ${pct(c.rate)} → 수업 보강 또는 문항에 요구 사항을 명시`;
    }

    function observation(it) {
      if (it.type === 'blank') return it.blanks.map((b) => `${b.id} ${pct(b.rate)}` + (b.topWrong.length ? ` (오답: ${b.topWrong.map((w) => `${w.text}×${w.count}`).join(', ')})` : '')).join('; ');
      return it.criteria.map((c) => `${c.desc} ${pct(c.rate)}`).join('; ');
    }

    // SPEC.md에 넣을 자동 생성 구역 (표시자 사이를 통째로 교체)
    function specSection(db, opt) {
      opt = opt || {};
      const { threshold, minN, list } = lowItems(db, opt);
      const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
      const L = [SPEC_BEGIN];
      L.push(`### 다음 학기 반영 대상 — ${opt.semester || '다음 학기'}`, '');
      L.push(`> 자동 생성 ${now().slice(0, 10)} · 기준: 정답률 ${Math.round(threshold * 100)}% 미만, 응답 ${minN}건 이상 [임의] · 정답률·변별도 정의는 §5`, '');
      if (!list.length) L.push('기준에 걸린 항목이 없습니다.');
      else {
        L.push('| 항목 | 능력단위 | 유형 | 응답 | 정답률 | 변별도 | 관찰 | 반영안 |', '|---|---|---|---|---|---|---|---|');
        for (const { unit, it } of list) {
          L.push(`| ${it.id} | ${cell(unit.name)} | ${it.type === 'blank' ? '빈칸' : '서술'} | ${it.n} | ${pct(it.rate)} | ${it.discrimination == null ? '-' : it.discrimination.toFixed(2)} | ${cell(observation(it))} | ${cell(suggestion(it))} |`);
        }
      }
      L.push(SPEC_END);
      return { markdown: L.join('\n'), count: list.length };
    }

    function applySpec(text, section) {
      const a = text.indexOf(SPEC_BEGIN), b = text.indexOf(SPEC_END);
      if (a >= 0 && b > a) return text.slice(0, a) + section + text.slice(b + SPEC_END.length);
      return text.replace(/\s*$/, '') + '\n\n' + section + '\n';
    }

    function scoresCsv(db) {
      const rows = [['제출번호', '학번', '능력단위', '제출시각', '상태', '점수', '만점', '확정대기점']];
      for (const s of listSubmissions(db)) rows.push([s.id, s.sid, s.unitName, s.submittedAt, s.status, s.total.score, s.total.max, s.total.pendingMax]);
      return '﻿' + rows.map((r) => r.map((v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
    }

    return {
      bank, publicItem, listUnits, getUnit, saveDraft, submit, result, noteMarkdown,
      listSubmissions, getSubmission, confirm, stats, lowItems, specSection, applySpec, scoresCsv
    };
  }

  return { createCore, emptyDb, httpErr, SPEC_BEGIN, SPEC_END };
});
