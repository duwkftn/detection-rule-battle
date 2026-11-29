// API 라우팅. 세션 저장 방식(쿠키·sessionStorage)과 영속화는 호출하는 쪽(server.js, demo/shim.js)이 맡는다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core'));
  else root.Api = factory(root.Core);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const STUDENT_ID = /^\d{8,10}$/; // 학번 형식 [임의]

  // hooks: { isEnrolled(sid), checkPassword(pw), writeSpec(markdown) -> {written, path}|null, persist() }
  function createApi(core, hooks) {
    const routes = [];
    const on = (method, re, role, fn, mutates) => routes.push({ method, re, role, fn, mutates });
    const json = (body, status) => ({ status: status || 200, json: body });

    on('GET', /^\/api\/me$/, null, (c) => json(c.session ? { role: c.session.role, sid: c.session.sid || null } : { role: null }));
    on('POST', /^\/api\/login$/, null, (c) => {
      const sid = String((c.body && c.body.studentId) || '').trim();
      if (!STUDENT_ID.test(sid)) throw C.httpErr(400, '학번은 숫자 8~10자리입니다');
      if (!hooks.isEnrolled(sid)) throw C.httpErr(403, '수강생 명단에 없는 학번입니다');
      c.login({ role: 'student', sid });
      return json({ role: 'student', sid });
    });
    on('POST', /^\/api\/prof\/login$/, null, (c) => {
      if (!hooks.checkPassword(String((c.body && c.body.password) || ''))) throw C.httpErr(401, '비밀번호가 맞지 않습니다');
      c.login({ role: 'prof' });
      return json({ role: 'prof' });
    });
    on('POST', /^\/api\/logout$/, null, (c) => { c.logout(); return json({ ok: true }); });

    // 학생
    on('GET', /^\/api\/units$/, 'student', (c) => json(core.listUnits(c.db, c.session.sid)));
    on('GET', /^\/api\/units\/([\w-]+)$/, 'student', (c, m) => json(core.getUnit(c.db, c.session.sid, m[1])));
    on('PUT', /^\/api\/drafts\/([\w-]+)$/, 'student', (c, m) => json(core.saveDraft(c.db, c.session.sid, m[1], c.body && c.body.answers)), true);
    on('POST', /^\/api\/submit\/([\w-]+)$/, 'student', (c, m) => json(core.submit(c.db, c.session.sid, m[1], c.body && c.body.answers)), true);
    on('GET', /^\/api\/results\/([\w-]+)$/, 'student', (c, m) => json(core.result(c.db, c.session.sid, m[1])));
    on('GET', /^\/api\/results\/([\w-]+)\/note\.md$/, 'student', (c, m) => ({
      status: 200, text: core.noteMarkdown(c.db, c.session.sid, m[1]), type: 'text/markdown; charset=utf-8', filename: `오답노트_${m[1]}_${c.session.sid}.md`
    }));

    // 교수
    on('GET', /^\/api\/prof\/units$/, 'prof', () => json(core.bank.units.map((u) => ({ id: u.id, name: u.name, itemCount: u.items.length }))));
    on('GET', /^\/api\/prof\/submissions$/, 'prof', (c) => json(core.listSubmissions(c.db, { unit: c.query.unit, pending: c.query.pending === '1' })));
    on('GET', /^\/api\/prof\/submissions\/(S\d+)$/, 'prof', (c, m) => json(core.getSubmission(c.db, m[1])));
    on('POST', /^\/api\/prof\/submissions\/(S\d+)\/confirm$/, 'prof', (c, m) => json(core.confirm(c.db, m[1], c.body && c.body.itemId, c.body || {}, 'prof')), true);
    on('GET', /^\/api\/prof\/stats\/([\w-]+)$/, 'prof', (c, m) => json(core.stats(c.db, m[1])));
    on('GET', /^\/api\/prof\/scores\.csv$/, 'prof', (c) => ({ status: 200, text: core.scoresCsv(c.db), type: 'text/csv; charset=utf-8', filename: '점수.csv' }));
    on('POST', /^\/api\/prof\/spec$/, 'prof', (c) => {
      const b = c.body || {};
      const opt = {
        threshold: b.threshold != null ? Math.min(1, Math.max(0, Number(b.threshold))) : undefined,
        minN: b.minN != null ? Math.max(1, Math.floor(Number(b.minN))) : undefined,
        semester: typeof b.semester === 'string' ? b.semester.slice(0, 40) : undefined
      };
      const sec = core.specSection(c.db, opt);
      const w = b.write ? hooks.writeSpec(sec.markdown) : null;
      return json(Object.assign(sec, { written: !!(w && w.written), path: w ? w.path : null, canWrite: !!hooks.canWriteSpec }));
    });

    function handle(ctx, method, path) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = path.match(r.re);
        if (!m) continue;
        try {
          if (r.role && (!ctx.session || ctx.session.role !== r.role)) {
            throw C.httpErr(ctx.session ? 403 : 401, ctx.session ? '권한이 없습니다' : '로그인이 필요합니다');
          }
          const res = r.fn(ctx, m);
          if (r.mutates) hooks.persist();
          return res;
        } catch (e) {
          if (e.status) return json({ error: e.message }, e.status);
          throw e;
        }
      }
      return json({ error: '없는 경로입니다' }, 404);
    }

    return { handle };
  }

  return { createApi, STUDENT_ID };
});
