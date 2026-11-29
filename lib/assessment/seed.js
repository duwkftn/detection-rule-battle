// 가상 학생 응답 만들기 (데모·스크린샷·통계 확인용). seed가 같으면 결과도 같다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./grader'));
  else root.Seed = factory(root.Grader);
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // 학생들이 실제로 자주 헷갈리는 답(가상). 통계 화면의 '흔한 오답'을 보여 주려는 용도.
  const CONFUSION = {
    'NW-01.b1': ['중복', '규칙 충돌'], 'NW-02.b1': ['블랙리스트', '최소 권한'], 'NW-02.b2': ['기본 허용', 'permit any'],
    'NW-03.b1': ['미러링', 'TAP'], 'NW-03.b2': ['페일오버', '이중화', '페일오버'], 'NW-04.b1': ['내부망', 'VLAN'],
    'NW-05.b1': ['전송', 'transport'], 'SY-01.b1': ['/etc/passwd', '/etc/group'], 'SY-02.b1': ['pam_tally2', 'pam_tally2', 'pam_pwquality'],
    'SY-03.b1': ['SetGID', 'sticky bit'], 'SY-04.b1': ['PasswordAuthentication', 'AllowUsers'], 'SY-05.b1': ['/var/log/messages', 'syslog'],
    'SY-05.b2': ['/var/log/messages', '/var/log/auth.log'], 'IR-01.b1': ['무결성', '중요도'], 'IR-02.b1': ['무결성', '증거 무결성', '무결성'],
    'IR-03.b1': ['체크섬', 'CRC'], 'IR-04.b1': ['제거', '전원 차단'], 'IR-05.b1': ['패턴', '시계열']
  };
  // 문항별 난이도 보정(가상): 음수일수록 어렵다
  const DIFF = { 'NW-01': 0.1, 'NW-02': -0.3, 'NW-04': 0.15, 'NW-07': 0.1, 'SY-01': 0.15, 'SY-02': -0.4, 'SY-03': 0.05, 'SY-04': 0.1, 'SY-06': -0.35, 'IR-02': -0.45, 'IR-03': 0.15, 'IR-04': 0.1, 'IR-06': -0.25 };

  function essayText(it, a, r) {
    const parts = [['작업 전에 영향 범위를 먼저 파악하고 관련 담당자와 일정을 맞춘다.', '상황을 정리한 뒤 아래 순서대로 처리하는 것이 좋다고 생각한다.', '운영 중인 서비스에 영향이 없도록 단계별로 진행한다.'][Math.floor(r() * 3)]];
    for (const c of it.rubric) {
      const p = clamp(a + (DIFF[it.id] || 0) + (r() - 0.5) * 0.4, 0.05, 0.97);
      if (r() > p) continue;
      const words = c.keywords.filter(() => r() < 0.85).map((g) => g[Math.floor(r() * Math.min(3, g.length))]);
      if (words.length) parts.push(`${words.join(', ')}${r() < 0.5 ? ' 순서로 처리한다.' : ' 부분을 확인한다.'}`);
    }
    if (parts.length === 1) parts.push('담당자에게 알리고 상황을 지켜본다. 문제가 생기면 대응한다.');
    parts.push('마지막으로 진행 결과를 정리해서 관련 부서와 공유하고 기록으로 남긴다.');
    return parts.join(' ');
  }

  // core: createCore 결과, db: 데이터, opts: { students, seed, pendingRate, start }
  function seed(core, db, opts) {
    opts = opts || {};
    const n = opts.students || 24;
    const r = rng(opts.seed || 20261129);
    const start = Date.parse(opts.start || '2026-11-20T09:00:00+09:00');
    const sids = [];
    for (let i = 0; i < n; i++) sids.push(String(20250100 + i * 7 + 3));
    for (const u of core.bank.units) {
      sids.forEach((sid, si) => {
        const a = clamp(0.5 + r() * 0.45, 0, 1);
        const ans = {};
        for (const it of u.items) {
          if (it.type === 'blank') {
            ans[it.id] = {};
            for (const b of it.blanks) {
              const p = clamp(a + (DIFF[it.id] || 0) + (r() - 0.5) * 0.3, 0.03, 0.98);
              if (r() < p) { const keys = [b.answer].concat(b.synonyms || []); ans[it.id][b.id] = r() < 0.7 ? b.answer : keys[Math.floor(r() * Math.min(keys.length, 4))]; }
              else if (r() < 0.2) ans[it.id][b.id] = '';
              else { const c = CONFUSION[it.id + '.' + b.id] || ['모름']; ans[it.id][b.id] = c[Math.floor(r() * c.length)]; }
            }
          } else ans[it.id] = essayText(it, a, r);
        }
        core.submit(db, sid, u.id, ans);
        const sub = db.submissions[db.submissions.length - 1];
        sub.submittedAt = new Date(start + si * 37 * 60000 + Math.floor(r() * 600000)).toISOString();
        // 교수 확정: 대부분은 초안 근처에서 확정, 일부는 대기로 남긴다
        for (const it of u.items.filter((x) => x.type === 'essay')) {
          if (r() < (opts.pendingRate != null ? opts.pendingRate : 0.12)) continue;
          const d = sub.graded[it.id];
          const scores = {};
          for (const c of d.criteria) scores[c.id] = clamp(c.score + (r() < 0.2 ? (r() < 0.5 ? -1 : 1) : 0), 0, c.points);
          core.confirm(db, sub.id, it.id, { scores, comment: '' }, 'seed');
        }
      });
    }
    return sids;
  }

  return { seed, rng };
});
