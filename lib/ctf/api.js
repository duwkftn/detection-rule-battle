// CTF API (/api/ctf/*). 세션은 13장 서버와 같이 쓴다: 학생(student) = 참가자, 교수(prof) = 관리자.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CtfApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function createCtfApi(ctf, hooks) {
    // hooks: { persist(), saveEvidence(id, base64, mime), readEvidence(id) -> { base64 } | null }
    const routes = [];
    const on = (method, re, role, fn, mutates) => routes.push({ method, re, role, fn, mutates });
    const ok = (json, status) => ({ status: status || 200, json });
    const S = 'student', A = 'prof';
    const sid = (c) => c.session.sid;

    on('GET', /^\/api\/ctf\/me$/, S, (c) => ok({ team: ctf.myTeam(c.db, sid(c)), phase: ctf.phase(c.db), config: { start: ctf.ensure(c.db).config.start, end: ctf.ensure(c.db).config.end, teamMax: ctf.ensure(c.db).config.teamMax } }));
    on('POST', /^\/api\/ctf\/team\/create$/, S, (c) => ok(ctf.createTeam(c.db, sid(c), c.body && c.body.name)), true);
    on('POST', /^\/api\/ctf\/team\/join$/, S, (c) => ok(ctf.joinTeam(c.db, sid(c), c.body && c.body.code)), true);
    on('GET', /^\/api\/ctf\/challenges$/, S, (c) => ok(ctf.listChallenges(c.db, sid(c))));
    on('GET', /^\/api\/ctf\/challenges\/([a-z0-9-]+)$/, S, (c, m) => ok(ctf.getChallenge(c.db, sid(c), m[1])));
    on('POST', /^\/api\/ctf\/challenges\/([a-z0-9-]+)\/submit$/, S, (c, m) => ok(ctf.submit(c.db, sid(c), m[1], c.body && c.body.flag)), true);
    on('GET', /^\/api\/ctf\/reports$/, S, (c) => ok(ctf.listReports(c.db, sid(c))));
    on('POST', /^\/api\/ctf\/reports$/, S, (c) => ok(ctf.createReport(c.db, sid(c), c.body)), true);
    on('GET', /^\/api\/ctf\/reports\/(R\d+)$/, S, (c, m) => ok(ctf.getReport(c.db, sid(c), m[1])));
    on('PUT', /^\/api\/ctf\/reports\/(R\d+)$/, S, (c, m) => ok(ctf.updateReport(c.db, sid(c), m[1], c.body)), true);
    on('POST', /^\/api\/ctf\/reports\/(R\d+)\/evidence$/, S, (c, m) => ok(ctf.addEvidence(c.db, sid(c), m[1], c.body, hooks.saveEvidence)), true);
    on('POST', /^\/api\/ctf\/reports\/(R\d+)\/fix$/, S, (c, m) => ok(ctf.submitFix(c.db, sid(c), m[1], c.body)), true);
    on('GET', /^\/api\/ctf\/evidence\/(E[\w]+)$/, 'any', (c, m) => {
      const meta = ctf.evidenceMeta(c.db, m[1], { admin: c.session.role === A, sid: c.session.sid });
      const f = hooks.readEvidence(m[1]);
      if (!f) return ok({ error: '없음' }, 404);
      return { status: 200, binary: f.base64, type: meta.mime };
    });
    on('GET', /^\/api\/ctf\/scoreboard$/, 'any', (c) => ok(ctf.scoreboard(c.db)));

    // 관리자
    on('GET', /^\/api\/ctf\/admin\/overview$/, A, (c) => ok(ctf.overview(c.db)));
    on('PUT', /^\/api\/ctf\/admin\/config$/, A, (c) => ok(ctf.setConfig(c.db, c.body || {})), true);
    on('POST', /^\/api\/ctf\/admin\/challenges$/, A, (c) => ok(ctf.createChallenge(c.db, c.body)), true);
    on('PUT', /^\/api\/ctf\/admin\/challenges\/([a-z0-9-]+)$/, A, (c, m) => ok(ctf.updateChallenge(c.db, m[1], c.body)), true);
    on('GET', /^\/api\/ctf\/admin\/challenges\/([a-z0-9-]+)\/writeup$/, A, (c, m) => ok(ctf.writeup(c.db, m[1])));
    on('GET', /^\/api\/ctf\/admin\/deploy$/, A, (c) => ok(ctf.deployment(c.db)));
    on('GET', /^\/api\/ctf\/admin\/reports$/, A, (c) => ok(ctf.adminReports(c.db, { status: c.query.status })));
    on('GET', /^\/api\/ctf\/admin\/reports\/(R\d+)$/, A, (c, m) => ok(ctf.adminReport(c.db, m[1])));
    on('POST', /^\/api\/ctf\/admin\/reports\/(R\d+)\/triage$/, A, (c, m) => ok(ctf.triage(c.db, m[1])), true);
    on('POST', /^\/api\/ctf\/admin\/reports\/(R\d+)\/verdict$/, A, (c, m) => ok(ctf.verdict(c.db, m[1], c.body)), true);
    on('POST', /^\/api\/ctf\/admin\/reports\/(R\d+)\/recheck$/, A, (c, m) => ok(ctf.recheck(c.db, m[1], c.body)), true);

    function handle(ctx, method, path) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = path.match(r.re);
        if (!m) continue;
        try {
          if (!ctx.session) { const e = new Error('로그인이 필요합니다'); e.status = 401; throw e; }
          if (r.role !== 'any' && ctx.session.role !== r.role) { const e = new Error('권한이 없습니다'); e.status = 403; throw e; }
          const res = r.fn(ctx, m);
          if (r.mutates) hooks.persist();
          return res;
        } catch (e) {
          if (e.status) { if (r.mutates) hooks.persist(); return ok(Object.assign({ error: e.message }, e.extra || {}), e.status); }
          throw e;
        }
      }
      return null;
    }
    return { handle };
  }
  return { createCtfApi };
});
