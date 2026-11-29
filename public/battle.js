// 15장 룰 배틀 화면: 참가자(룰 편집·제출·버전·실시간 피드·점수판) / 교수(재생 제어·참가자·정답표·학기 대시보드)
(function () {
  'use strict';
  let X;
  const e = (s) => X.esc(s);
  const fmt = (t) => (t ? new Date(t).toLocaleTimeString('ko-KR', { hour12: false }) : '-');
  const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초`; };
  const pct = (x) => (x == null ? '-' : Math.round(x * 100) + '%');
  const ST = { idle: ['대기', ''], running: ['재생 중', 'ok'], paused: ['일시 정지', 'warn'], ended: ['종료', ''] };
  const tabs = (items, on) => `<div class="tabs">${items.map(([h, l]) => `<a href="${h}" class="${h === on ? 'on' : ''}">${l}</a>`).join('')}</div>`;
  const playerTabs = (on) => tabs([['#/battle', '룰 작성'], ['#/battle/board', '점수판'], ['#/battle/guide', '룰 문법']], on);
  const profTabs = (on) => tabs([['#/battle', '재생 제어'], ['#/battle/board', '점수판'], ['#/battle/dashboard', '학기 대시보드'], ['#/battle/answers', '정답표'], ['#/battle/guide', '룰 문법']], on);
  const STARTER = `# 룰 묶음: 룰 사이는 --- 로 나눈다. 아래는 예시다.
title: 관리자 로그인 실패 반복
source: web
where: uri startswith "/admin/login" and status in [401, 403]
threshold: count >= 3 by src_ip within 60s
level: high
---
title: SQL 인젝션 구문
source: web
where: uri contains_any ["union select", "' or '"]`;

  function stateBar(st) {
    const [label, cls] = ST[st.status];
    const left = st.status === 'running' ? ` · 남은 시간 ${dur(st.durationMs - st.elapsedMs)}` : '';
    return `<div class="row small"><span class="badge ${cls}">${label}</span><span>흘린 로그 <b>${st.released}</b> / ${st.total}${left}</span></div>
      <div class="progress" role="progressbar" aria-valuenow="${st.released}" aria-valuemax="${st.total}"><i data-w="${st.total ? (st.released / st.total) * 100 : 0}"></i></div>`;
  }
  const setW = (root) => root.querySelectorAll('[data-w]').forEach((el) => { el.style.width = Number(el.dataset.w) + '%'; });
  const kpi = (r) => `<div class="kpi"><div>점수<b>${r.score}</b></div><div>정탐<b>${r.tp}</b></div><div>오탐<b>${r.fp}</b></div><div>미탐<b>${r.fn}</b></div><div>실행 가중치<b>${r.runtime}</b></div><div>경보<b>${r.alerts}</b></div></div>`;

  async function route(parts, tools) {
    X = tools;
    const p = parts[0] || '';
    if (p === 'board') return viewBoard();
    if (p === 'guide') return viewGuide();
    if (X.me.role === 'prof') {
      if (p === 'dashboard') return viewDashboard();
      if (p === 'answers') return viewAnswers();
      return viewControl();
    }
    return viewPlayer();
  }

  // ── 참가자 ──────────────────────────────────────────
  async function viewPlayer() {
    const m = await X.call('GET', '/api/battle/me');
    const draft = (() => { try { return localStorage.getItem('battle-draft'); } catch (err) { return null; } })();
    const text = draft || (m.latest && m.latest.text) || STARTER;
    X.app.innerHTML = `<h1>탐지 룰 배틀</h1>${playerTabs('#/battle')}<div id="st"></div>
      <div class="battle-grid">
        <section class="card"><div class="row"><h2>룰 묶음</h2><span class="spacer"></span><span id="pc" class="small" role="status"></span></div>
          <textarea id="rt" class="rules" spellcheck="false" aria-label="룰 묶음">${e(text)}</textarea>
          <div id="perr" class="perr" role="alert"></div>
          <div class="row"><button class="primary" id="sub">제출 (즉시 채점)</button><span id="sm" class="small" role="status"></span><span class="spacer"></span><a href="#/battle/guide" class="small">룰 문법·필드</a></div></section>
        <section><div class="card" id="mine"></div><div class="card"><h2>실시간 로그 <span class="small muted">(최근 30줄, 무작위 순서로 흘러옴)</span></h2><div class="feed" id="feed"></div></div></div>
      </section>
      </div>
      <div class="card"><h2>제출 기록 <span class="small muted">(지금까지 흘러온 로그로 다시 채점한 점수)</span></h2><div id="vers"></div></div>`;
    const rt = document.getElementById('rt');
    const check = () => {
      const p = window.Rules.parse(rt.value);
      document.getElementById('pc').textContent = p.errors.length ? `오류 ${p.errors.length}` : `룰 ${p.rules.length}개 · 문법 정상`;
      document.getElementById('perr').textContent = p.errors.map((x) => `룰 ${x.rule} · ${x.line}행: ${x.msg}`).join('\n');
      try { localStorage.setItem('battle-draft', rt.value); } catch (err) { /* 무시 */ }
    };
    rt.addEventListener('input', check); check();
    document.getElementById('sub').addEventListener('click', async () => {
      const sm = document.getElementById('sm');
      try { const r = await X.call('POST', '/api/battle/rules', { text: rt.value }); sm.textContent = `v${r.latest.version} 제출 ${fmt(r.latest.at)}`; draw(r); }
      catch (err) { sm.textContent = err.message; if (err.data && err.data.errors) document.getElementById('perr').textContent = err.data.errors.map((x) => `룰 ${x.rule} · ${x.line}행: ${x.msg}`).join('\n'); }
    });
    function draw(r) {
      document.getElementById('st').innerHTML = stateBar(r.state); setW(document.getElementById('st'));
      const L = r.latest;
      document.getElementById('mine').innerHTML = L ? `<h2>내 점수 <span class="small muted">v${L.version} · ${fmt(L.at)}</span></h2>${kpi(L.result)}
        <table class="small"><tr><th>룰</th><th>경보</th><th>정탐</th><th>오탐</th></tr>${L.result.perRule.map((x) => `<tr><td>${e(x.title)}</td><td>${x.alerts}</td><td>${x.tp}</td><td class="${x.fp ? 'err' : ''}">${x.fp}</td></tr>`).join('')}</table>
        <p class="small muted">점수 = 정탐(잡은 공격 사례) ×1 − 오탐(정상 위주 경보) ×2 − 미탐(놓친 사례) ×1 − 실행 가중치(연산 1000회당 1)</p>
        ${L.review ? `<h3>복기: 놓친 공격 사례 ${L.review.missed.length}</h3><ul class="small">${L.review.missed.map((x) => `<li>${e(x.name)} <span class="muted">(${e(x.from)})</span></li>`).join('') || '<li>없음</li>'}</ul>
          <h3>오탐 경보 예시</h3>${L.review.fpSamples.map((f) => `<div class="small"><b>${e(f.title)}</b> (사건 ${f.size}개)<div class="feed">${f.events.map((l) => `<div>${e(l)}</div>`).join('')}</div></div>`).join('') || '<p class="small">없음</p>'}` : ''}`
        : '<h2>내 점수</h2><p class="muted">아직 제출하지 않았습니다. 룰을 쓰고 제출하면 지금까지 흘러온 로그로 바로 채점합니다.</p>';
      document.getElementById('vers').innerHTML = r.versions.length ? `<table class="small"><tr><th>버전</th><th>제출 시각</th><th>룰 수</th><th>점수</th><th>정탐</th><th>오탐</th><th>미탐</th><th>실행</th></tr>${r.versions.map((v) => `<tr><td>v${v.version}</td><td>${fmt(v.at)}</td><td>${v.rules}</td><td><b>${v.score}</b></td><td>${v.tp}</td><td>${v.fp}</td><td>${v.fn}</td><td>${v.runtime}</td></tr>`).join('')}</table>` : '<p class="muted small">없음</p>';
    }
    let after = 0;
    const lines = [];
    async function pull() {
      const r = await X.call('GET', '/api/battle/me');
      draw(r);
      const total = r.state.released;
      if (total > after) {
        const f = await X.call('GET', `/api/battle/feed?after=${Math.max(after, total - 30)}&limit=30`);
        after = f.to;
        for (const ev of f.events) lines.push(ev);
        while (lines.length > 30) lines.shift();
        document.getElementById('feed').innerHTML = lines.slice().reverse().map((ev) => `<div><span class="src">${e(ev.src)}</span>${e(ev.raw)}</div>`).join('');
      } else if (!lines.length) document.getElementById('feed').innerHTML = '<span class="muted">재생이 시작되면 로그가 흘러옵니다.</span>';
    }
    draw(m);
    await pull();
    const t = setInterval(() => pull().catch(() => {}), 3000);
    X.setCleanup(() => clearInterval(t));
  }

  async function viewBoard() {
    const isProf = X.me.role === 'prof';
    X.app.innerHTML = `<h1>룰 배틀 점수판</h1>${isProf ? profTabs('#/battle/board') : playerTabs('#/battle/board')}<div id="b"></div>`;
    const draw = async () => {
      const sb = await X.call('GET', '/api/battle/scoreboard');
      const box = document.getElementById('b');
      box.innerHTML = `${stateBar(sb.state)}<div class="table-wrap"><table><tr><th>순위</th><th>참가자</th><th>점수</th><th>정탐</th><th>오탐</th><th>미탐</th><th>실행</th><th class="hide-sm">버전 · 제출</th></tr>
        ${sb.rows.map((r) => `<tr class="${X.me.sid === r.sid ? 'mine' : ''}"><td>${r.rank}</td><td>${e(r.sid)}</td><td class="tot">${r.score}</td><td>${r.tp}</td><td>${r.fp}</td><td>${r.fn}</td><td>${r.runtime}</td><td class="hide-sm small">v${r.version} · ${fmt(r.at)}</td></tr>`).join('')}</table></div>
        <p class="small muted">공격 사례 ${sb.incidents}개 중 지금까지 흘러온 것만 셉니다. 3초마다 새로 고침 · 동점이면 먼저 제출한 사람이 위.</p>`;
      setW(box);
    };
    await draw();
    const t = setInterval(() => draw().catch(() => {}), 3000);
    X.setCleanup(() => clearInterval(t));
  }

  function viewGuide() {
    const R = window.Rules;
    X.app.innerHTML = `<h1>룰 문법</h1>${X.me.role === 'prof' ? profTabs('#/battle/guide') : playerTabs('#/battle/guide')}
      <div class="card"><pre class="md">${e(`title: 룰 이름 (필수)
source: ${R.SOURCES.join(' | ')}   (필수)
where: 조건 [and 조건] [or 조건 …]     ← 여러 줄이면 줄끼리 and
where: not 필드 연산자 값
threshold: 집계 >= N [and 집계 >= N] by 필드[,필드] within 초s
level: low | medium | high

연산자: ${R.OPS.join('  ')}
값: "문자열" · 숫자 · ["목록"]   (문자열 비교는 대소문자 무시, 정규식 없음)
집계: count · distinct 필드 · sum 숫자필드
숫자 필드: ${[...R.NUMERIC].join(', ')}   len(필드)로 길이 비교 가능
필드: ${R.FIELDS.join(', ')}
제한: 룰 ${R.LIMITS.rules}개, 룰마다 조건 ${R.LIMITS.conds}개`)}</pre></div>
      <div class="card"><h2>채점</h2><ul class="small"><li>정탐: 경보의 사건 중 절반 이상이 공격이면 정탐 경보. 정탐 경보가 건드린 <b>공격 사례</b> 수만큼 +1</li><li>오탐: 정상 사건이 절반을 넘는 <b>경보</b>마다 −2</li><li>미탐: 흘러온 공격 사례 중 못 잡은 것마다 −1</li><li>실행 가중치: 룰이 평가한 조건·집계 연산 1000회당 −1 (서버 부하와 무관하게 같은 룰은 같은 값)</li></ul>
      <p class="small muted">로그는 7장 상관분석 샘플(방화벽·인증·IDS·웹·WAF)과 6장 WAF 시나리오입니다. 6장 탐지 정책: 목적지 기준 10초 합산 pps 5000 이상, 출발지 5개 이상이면 다수 출발지, 예외 대역 10.10.0.·192.168.50.</p></div>`;
  }

  // ── 교수 ────────────────────────────────────────────
  async function viewControl() {
    const st = await X.call('GET', '/api/battle/state');
    const ps = await X.call('GET', '/api/battle/admin/participants');
    X.app.innerHTML = `<h1>룰 배틀 운영</h1>${profTabs('#/battle')}<div class="card" id="st">${stateBar(st)}</div>
      <form class="card grid-form" id="cf"><h2>재생</h2><label>재생 시간(분)<input type="number" id="d" min="1" max="600" value="${Math.round(st.durationMs / 60000)}"></label><label>섞는 순서 seed<input type="number" id="s" value="${st.seed}"></label>
        <div class="row"><button class="primary" type="button" data-a="start">새로 시작</button><button type="button" data-a="pause">일시 정지</button><button type="button" data-a="resume">계속</button><button type="button" data-a="end">지금 종료</button><button type="button" data-a="reset">초기화(제출 삭제)</button></div><span id="m" class="small" role="status"></span></form>
      <h2>참가자 제출 <span class="badge">${ps.length}명</span></h2>
      <div class="table-wrap"><table><tr><th>학번</th><th>버전 (제출 시각 → 현재 점수)</th></tr>${ps.map((p) => `<tr><td>${e(p.sid)}</td><td class="small">${p.versions.map((v) => `v${v.version} ${fmt(v.at)} → <b>${v.score}</b>`).join(' · ')}</td></tr>`).join('')}</table></div>`;
    setW(X.app);
    X.app.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', async () => {
      const a = b.dataset.a;
      if (a === 'reset' && !confirm('모든 제출을 지우고 대기 상태로 돌립니다. 계속할까요?')) return;
      try { await X.call('POST', '/api/battle/admin/' + a, { durationMin: Number(document.getElementById('d').value), seed: Number(document.getElementById('s').value) }); viewControl(); }
      catch (err) { document.getElementById('m').textContent = err.message; }
    }));
  }
  async function viewAnswers() {
    const a = await X.call('GET', '/api/battle/admin/answers');
    X.app.innerHTML = `<h1>정답표 (공격 사례)</h1>${profTabs('#/battle/answers')}<p class="small muted">교수 전용. 참가자 피드에는 출처(시나리오 번호·결정표)가 나가지 않습니다.</p>
      <div class="table-wrap"><table><tr><th>사례</th><th>내용</th><th>출처</th><th>사건 수</th><th>원본 위치(앞 3개)</th></tr>${a.map((i) => `<tr><td class="mono">${e(i.id)}</td><td>${e(i.name)}</td><td>${e(i.from)}</td><td>${i.events}</td><td class="small">${i.origins.map(e).join('<br>')}</td></tr>`).join('')}</table></div>`;
  }
  async function viewDashboard() {
    const d = await X.call('GET', '/api/battle/admin/dashboard');
    const bar = (r) => `<div class="bar"><i data-w="${r == null ? 0 : r * 100}"></i></div>`;
    X.app.innerHTML = `<div class="row"><h1>학기 대시보드</h1><span class="spacer"></span><button id="md">Markdown 내려받기</button></div>${profTabs('#/battle/dashboard')}
      <p class="small muted">13장 종합 점검 · 14장 CTF · 15장 탐지 룰 배틀의 결과를 한 화면에 모았습니다. 다음 학기 SPEC.md·문제·수업 계획을 고칠 근거로 씁니다.</p>
      <div class="battle-grid">
        <section class="card"><h2>1. 룰 배틀 — 참가자별 오탐 상위 룰</h2>
          <table class="small"><tr><th>학번</th><th>점수</th><th>오탐</th><th>오탐 상위 룰</th></tr>${d.battle.participants.map((p) => `<tr><td>${e(p.sid)} <span class="muted">v${p.version}</span></td><td>${p.score}</td><td class="${p.fp ? 'err' : ''}">${p.fp}</td><td>${p.top.map((r) => `${e(r.title)} <b>${r.fp}</b>`).join('<br>') || '-'}</td></tr>`).join('')}</table>
          ${d.battle.commonFp.length ? `<h3>반 전체에서 오탐이 많은 룰</h3><ul class="small">${d.battle.commonFp.map((c) => `<li>${e(c.title)} — 오탐 ${c.fp}건, ${c.people}명</li>`).join('')}</ul>` : ''}</section>
        <section class="card"><h2>2. CTF — 문제별 정답률</h2>
          <table class="small"><tr><th>문제</th><th>정답률</th><th>해결</th><th>제보 / 유효 / 수정</th></tr>${d.ctf.map((c) => `<tr><td>${e(c.title)}<div class="muted">${e(c.unit)} · ${c.chapter}장</div></td><td><b>${pct(c.solveRate)}</b>${bar(c.solveRate)}</td><td>${c.solves}/${c.teams}</td><td>${c.reports} / ${c.valid} / ${c.fixed}</td></tr>`).join('')}</table></section>
      </div>
      <section class="card"><h2>3. 종합 점검 — 항목별 정답률</h2><div class="battle-grid">${d.assessment.map((u) => `<div><h3>${e(u.name)} <span class="small muted">제출 ${u.submissions}</span></h3>
        <table class="small"><tr><th>항목</th><th>응답</th><th>정답률</th><th>변별도</th></tr>${u.items.map((i) => `<tr class="${i.rate != null && i.rate < 0.6 && i.n >= 3 ? 'low' : ''}"><td>${e(i.id)} <span class="muted">${i.type === 'blank' ? '빈칸' : '서술'}</span></td><td>${i.n}</td><td><b>${pct(i.rate)}</b>${bar(i.rate)}</td><td>${i.discrimination == null ? '-' : i.discrimination.toFixed(2)}</td></tr>`).join('')}</table></div>`).join('')}</div>
        <p class="small muted">붉은 행: 정답률 60% 미만(응답 3건 이상). 13장 [SPEC.md 반영안]과 같은 기준입니다.</p></section>`;
    setW(X.app);
    document.getElementById('md').addEventListener('click', async () => { const r = await X.raw('GET', '/api/battle/admin/dashboard.md'); X.download(r.text, r.filename || '학기_대시보드.md'); });
  }

  window.BattleUI = { route };
})();
