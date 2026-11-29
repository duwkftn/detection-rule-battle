// 데모 모드: fetch 대신 같은 API 로직(13장 assessment + 14장 ctf + 15장 battle)을 브라우저 안에서 돌린다.
// 데이터는 localStorage, 로그인은 sessionStorage. 실제 운영에서는 쓰지 않는다.
(function () {
  'use strict';
  const KEY = 'ncs-battle15-demo-v1', EKEY = 'ncs-battle15-demo-ev', SKEY = 'ncs-battle15-demo-session';
  const q = new URLSearchParams(location.search);
  const S = (n) => { try { return window[n]; } catch (e) { return null; } };
  const ls = S('localStorage'), ss = S('sessionStorage');
  const get = (s, k) => { try { return s ? JSON.parse(s.getItem(k)) : null; } catch (e) { return null; } };
  const set = (s, k, v) => { try { if (s) s.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 */ } };
  const del = (s, k) => { try { if (s) s.removeItem(k); } catch (e) { /* 무시 */ } };
  window.__DEMO_RESET__ = () => { del(ls, KEY); del(ls, EKEY); del(ss, SKEY); };
  if (q.has('fresh')) window.__DEMO_RESET__();

  const B = window.DEMO_BANK;
  const core = Core.createCore(B);
  const ctf = Ctf.createCtf({ book: B.book, challenges: B.challenges });
  const battle = Battle.createBattle({ corpus: Corpus.build(B.ch7) });
  let db = get(ls, KEY);
  const ev = get(ls, EKEY) || {};
  const storeEv = (id, b64) => { ev[id] = b64; set(ls, EKEY, ev); };
  if (!db || (db.ctf && db.ctf.config.end && Date.now() > Date.parse(db.ctf.config.end))) {
    db = Core.emptyDb();
    const sids = Seed.seed(core, db, {});
    ctf.ensure(db);
    CtfSeed.seed(ctf, db, { now: Date.now(), sids, evidence: B.evidenceSample, store: storeEv });
    BattleSeed.seed(battle, db, { now: Date.now(), sids: sids.slice(4), samples: RuleSamples, minutesAgo: 14, durationMin: 30 });
  }
  const persist = () => set(ls, KEY, db);
  persist();
  let session = get(ss, SKEY);
  const as = q.get('as');
  if (as === 'prof') session = { role: 'prof' };
  else if (as && Api.STUDENT_ID.test(as)) session = { role: 'student', sid: as };

  const api = Api.createApi(core, { isEnrolled: () => true, checkPassword: (pw) => pw === 'demo', canWriteSpec: false, writeSpec: () => null, persist });
  const battleApi = BattleApi.createBattleApi(battle, { persist }, { assessment: core, ctf });
  const ctfApi = CtfApi.createCtfApi(ctf, { persist, saveEvidence: storeEv, readEvidence: (id) => (ev[id] ? { base64: ev[id] } : null) });
  const clone = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
  window.__EVIDENCE__ = (id) => {
    const meta = db.ctf.evidence[id];
    return meta && ev[id] ? `data:${meta.mime};base64,${ev[id]}` : '';
  };
  window.__API__ = async function (method, path, body) {
    const u = new URL(path, 'http://demo');
    const ctx = {
      db, session, body: clone(body), query: Object.fromEntries(u.searchParams),
      login(s) { session = s; set(ss, SKEY, s); },
      logout() { session = null; del(ss, SKEY); }
    };
    const r = u.pathname.startsWith('/api/battle/') ? (battleApi.handle(ctx, method, u.pathname) || { status: 404, json: { error: '없는 경로' } }) : u.pathname.startsWith('/api/ctf/') ? (ctfApi.handle(ctx, method, u.pathname) || { status: 404, json: { error: '없는 경로' } }) : api.handle(ctx, method, u.pathname);
    return r.text != null ? { status: r.status, text: r.text, filename: r.filename } : { status: r.status, json: clone(r.json) };
  };
})();
