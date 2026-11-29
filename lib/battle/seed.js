// 가상 룰 배틀 진행 상황 (데모·스크린샷용): 참가자 10명이 표본 룰 묶음을 여러 버전으로 낸다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BattleSeed = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [버전별 표본 묶음 이름] — 처음엔 시끄럽다가 고쳐 나가는 사람, 처음부터 잘하는 사람 등
  const PLANS = [['noisy', 'good', 'best'], ['partial', 'good'], ['web', 'good', 'best'], ['noisy'], ['partial', 'web'], ['good'], ['noisy', 'partial'], ['web'], ['partial'], ['noisy', 'web', 'good']];
  // battle: createBattle 결과, db, opts: { now(ms), sids, samples(RuleSamples), minutesAgo, durationMin }
  function seed(battle, db, opts) {
    const b = battle.ensure(db);
    const start = opts.now - opts.minutesAgo * 60000;
    Object.assign(b.replay, { status: 'running', seed: 15, durationMs: opts.durationMin * 60000, elapsedMs: 0, runningSince: start, startedAt: start });
    opts.sids.slice(0, PLANS.length).forEach((sid, i) => {
      b.subs[sid] = PLANS[i].map((name, k) => ({ version: k + 1, at: start + (2 + i * 0.7 + k * 3.1) * 60000, text: opts.samples.text(name), rules: opts.samples.SETS[name].length }));
    });
    return db;
  }
  return { seed };
});
