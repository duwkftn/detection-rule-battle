// 룰 배틀 API (/api/battle/*). 세션은 13·14장과 같다: 학생 = 참가자, 교수 = 관리자.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BattleApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // ext: { assessment: 13장 core, ctf: 14장 core } — 학기 대시보드에서 쓴다
  function createBattleApi(battle, hooks, ext) {
    const routes = [];
    const on = (method, re, role, fn, mutates) => routes.push({ method, re, role, fn, mutates });
    const ok = (json, status) => ({ status: status || 200, json });
    on('GET', /^\/api\/battle\/state$/, 'any', (c) => ok(battle.state(c.db)));
    on('GET', /^\/api\/battle\/feed$/, 'any', (c) => ok(battle.feed(c.db, c.query.after, c.query.limit)));
    on('GET', /^\/api\/battle\/scoreboard$/, 'any', (c) => ok(battle.scoreboard(c.db)));
    on('GET', /^\/api\/battle\/me$/, 'student', (c) => ok(battle.mine(c.db, c.session.sid)));
    on('POST', /^\/api\/battle\/rules$/, 'student', (c) => ok(battle.submit(c.db, c.session.sid, c.body && c.body.text)), true);
    on('POST', /^\/api\/battle\/admin\/(start|pause|resume|end|reset)$/, 'prof', (c, m) => ok(battle.control(c.db, m[1], c.body)), true);
    on('GET', /^\/api\/battle\/admin\/participants$/, 'prof', (c) => ok(battle.participants(c.db)));
    on('GET', /^\/api\/battle\/admin\/answers$/, 'prof', () => ok(battle.answerKey()));
    on('GET', /^\/api\/battle\/admin\/dashboard$/, 'prof', (c) => ok(battle.dashboard(c.db, ext)));
    on('GET', /^\/api\/battle\/admin\/dashboard\.md$/, 'prof', (c) => ({ status: 200, text: battle.dashboardMarkdown(c.db, ext), type: 'text/markdown; charset=utf-8', filename: '학기_대시보드.md' }));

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
          if (e.status) return ok(Object.assign({ error: e.message }, e.extra || {}), e.status);
          throw e;
        }
      }
      return null;
    }
    return { handle };
  }
  return { createBattleApi };
});
