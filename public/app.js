// 화면: 학번 로그인 → 능력단위 선택 → 풀이(30초 자동 저장) → 제출 → 결과·오답 노트 / 교수 채점·정답률
(function () {
  'use strict';
  const AUTOSAVE_MS = 30000;
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x) => (x == null ? '-' : Math.round(x * 100) + '%');
  const time = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { hour12: false }) : '-');
  let me = { role: null };
  let cleanup = null;

  // ── API ─────────────────────────────────────────────
  async function raw(method, path, body) {
    if (window.__API__) return window.__API__(method, path, body);
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const type = r.headers.get('content-type') || '';
    if (type.includes('application/json')) return { status: r.status, json: await r.json() };
    const cd = r.headers.get('content-disposition') || '';
    const fm = /filename\*=UTF-8''([^;]+)/.exec(cd);
    return { status: r.status, text: await r.text(), filename: fm ? decodeURIComponent(fm[1]) : null };
  }
  async function call(method, path, body) {
    const r = await raw(method, path, body);
    if (r.status === 401 && !/login$/.test(path)) { me = { role: null }; location.hash = path.includes('/prof/') ? '#/prof/login' : '#/login'; throw new Error('로그인이 필요합니다'); }
    if (r.status >= 400) throw new Error((r.json && r.json.error) || '요청 실패 (' + r.status + ')');
    return r.json !== undefined ? r.json : r;
  }
  function download(text, filename, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/markdown;charset=utf-8' }));
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function setBars(root) {
    root.querySelectorAll('[data-w]').forEach((el) => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.w))) + '%'; });
    root.querySelectorAll('[data-left]').forEach((el) => { el.style.left = Number(el.dataset.left) + '%'; });
  }
  const bar = (rate, th) => `<div class="bar" role="img" aria-label="정답률 ${pct(rate)}"><i data-w="${rate == null ? 0 : rate * 100}"></i>${th != null ? `<span class="th" data-left="${th * 100}"></span>` : ''}</div>`;
  function fail(e) { app.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p><a href="#/">처음으로</a></div>`; }

  function renderWho() {
    // 14·15장: 종합 점검 · CTF · 룰 배틀을 오가는 메뉴
    const h = location.hash, isC = h.startsWith('#/ctf'), isB = h.startsWith('#/battle');
    const mode = (a, b) => `<nav class="modes" aria-label="모드"><a href="${a}" class="${isC || isB ? '' : 'on'}">종합 점검</a><a href="${b}" class="${isC ? 'on' : ''}">CTF</a><a href="#/battle" class="${isB ? 'on' : ''}">룰 배틀</a></nav>`;
    if (me.role === 'student') who.innerHTML = `${mode('#/units', '#/ctf')}학번 <b>${esc(me.sid)}</b> <button type="button" data-act="logout">로그아웃</button>`;
    else if (me.role === 'prof') who.innerHTML = `${mode('#/prof', '#/ctf/admin')}교수 <button type="button" data-act="logout">로그아웃</button>`;
    else who.innerHTML = '';
  }
  who.addEventListener('click', async (e) => {
    if (e.target.dataset.act !== 'logout') return;
    if (cleanup) { await cleanup(); cleanup = null; }
    await call('POST', '/api/logout', {});
    me = { role: null }; renderWho(); location.hash = '#/login';
  });

  // ── 라우터 ───────────────────────────────────────────
  async function route() {
    if (cleanup) { const c = cleanup; cleanup = null; try { await c(); } catch (e) { /* 무시 */ } }
    const h = location.hash.replace(/^#/, '') || '/';
    const parts = h.split('/').filter(Boolean);
    try {
      if (h === '/') {
        location.replace(me.role === 'prof' ? '#/prof' : me.role === 'student' ? '#/units' : '#/login');
        return;
      }
      if (parts[0] === 'login') return viewLogin();
      if (parts[0] === 'battle') {
        if (!me.role) { location.replace('#/login'); return; }
        renderWho();
        return await window.BattleUI.route(parts.slice(1), { me, app, call, raw, esc, download, fail, setCleanup: (fn) => { cleanup = fn; } });
      }
      if (parts[0] === 'ctf') {
        if (!me.role) { location.replace('#/login'); return; }
        renderWho();
        return await window.CTF.route(parts.slice(1), { me, app, call, raw, esc, download, time, fail, setCleanup: (fn) => { cleanup = fn; } });
      }
      renderWho();
      if (parts[0] === 'prof') {
        if (parts[1] === 'login') return viewProfLogin();
        if (me.role !== 'prof') { location.replace('#/prof/login'); return; }
        if (parts[1] === 'grade') return await viewGrade(parts[2]);
        if (parts[1] === 'stats') return await viewStats(parts[2]);
        return await viewProfHome();
      }
      if (me.role !== 'student') { location.replace('#/login'); return; }
      if (parts[0] === 'units') return await viewUnits();
      if (parts[0] === 'solve') return await viewSolve(parts[1]);
      if (parts[0] === 'result') return await viewResult(parts[1]);
      location.replace('#/');
    } catch (e) { fail(e); }
    finally { app.focus({ preventScroll: true }); }
  }
  window.addEventListener('hashchange', route);

  // ── 로그인 ───────────────────────────────────────────
  function viewLogin() {
    app.innerHTML = `<form class="card narrow" id="f">
      <h1>학번 로그인</h1>
      <p class="muted small">능력단위별 종합 점검입니다. 풀이는 30초마다 자동 저장됩니다.</p>
      <label for="sid">학번</label>
      <input id="sid" inputmode="numeric" autocomplete="username" required pattern="\\d{8,10}" placeholder="${window.DEMO ? '예: 20260001' : '숫자 8~10자리'}">
      <div class="row"><button class="primary" type="submit">시작</button><span class="spacer"></span><a href="#/prof/login" class="small">교수 화면</a></div>
      <p class="err" id="msg" role="alert"></p></form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { me = await call('POST', '/api/login', { studentId: f.sid.value.trim() }); renderWho(); location.hash = '#/units'; }
      catch (err) { document.getElementById('msg').textContent = err.message; }
    });
    f.sid.focus();
  }
  function viewProfLogin() {
    app.innerHTML = `<form class="card narrow" id="f">
      <h1>교수 로그인</h1>
      <label for="pw">비밀번호</label>
      <input id="pw" type="password" autocomplete="current-password" required ${window.DEMO ? 'placeholder="데모: demo"' : ''}>
      <div class="row"><button class="primary" type="submit">로그인</button><span class="spacer"></span><a href="#/login" class="small">학생 로그인</a></div>
      <p class="err" id="msg" role="alert"></p></form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { me = await call('POST', '/api/prof/login', { password: f.pw.value }); renderWho(); location.hash = '#/prof'; }
      catch (err) { document.getElementById('msg').textContent = err.message; }
    });
    f.pw.focus();
  }

  // ── 능력단위 선택 ────────────────────────────────────
  const STATUS = { none: ['미응시', ''], draft: ['풀이 중', 'warn'], submitted: ['채점 중', 'warn'], graded: ['채점 완료', 'ok'] };
  async function viewUnits() {
    const units = await call('GET', '/api/units');
    app.innerHTML = `<h1>능력단위 선택</h1><p class="muted">능력단위마다 한 번 제출할 수 있습니다.</p>
      <div class="grid">${units.map((u) => {
        const [label, cls] = STATUS[u.status];
        const btn = u.status === 'none' ? `<a class="btn primary" href="#/solve/${u.id}">풀기</a>`
          : u.status === 'draft' ? `<a class="btn primary" href="#/solve/${u.id}">이어서 풀기</a>`
          : `<a class="btn" href="#/result/${u.id}">결과·오답 노트</a>`;
        const score = u.total ? `<div><span class="score-big">${u.total.score}</span> / ${u.total.max}${u.total.pendingMax ? ` <span class="badge warn">서술형 ${u.total.pendingMax}점 확정 대기</span>` : ''}</div>` : '';
        return `<div class="card"><div class="row"><b>${esc(u.name)}</b><span class="spacer"></span><span class="badge ${cls}">${label}</span></div>
          <div class="muted small">${u.itemCount}개 항목 · ${u.max}점${u.savedAt ? ` · 마지막 저장 ${time(u.savedAt)}` : ''}</div>${score}<div>${btn}</div></div>`;
      }).join('')}</div>`;
  }

  // ── 풀이 ─────────────────────────────────────────────
  function blankPrompt(it, ans) {
    return esc(it.prompt).replace(/\{\{(\w+)\}\}/g, (m, id) =>
      `<input class="blank" data-item="${it.id}" data-blank="${id}" aria-label="${it.id} 빈칸 ${id}" autocomplete="off" maxlength="200" value="${esc((ans && ans[id]) || '')}">`);
  }
  async function viewSolve(unitId) {
    const u = await call('GET', '/api/units/' + encodeURIComponent(unitId));
    if (u.submitted) { location.replace('#/result/' + unitId); return; }
    const draft = u.draft || {};
    app.innerHTML = `<div class="sticky row"><div><h1>${esc(u.name)}</h1><span class="muted small">${u.items.length}개 항목 · ${u.max}점</span></div>
        <span class="spacer"></span><span id="progress" class="badge"></span><span id="saved" class="muted small" aria-live="polite"></span>
        <button type="button" id="save">저장</button><button type="button" class="primary" id="submit">제출</button></div>
      ${u.items.map((it, i) => `<section class="card" data-id="${it.id}">
        <div class="item-head"><b>${i + 1}.</b><span class="badge">${it.type === 'blank' ? '빈칸' : '서술'}</span><span class="badge">${it.points}점</span><span class="muted small">${it.id}</span></div>
        ${it.type === 'blank' ? `<p class="prompt">${blankPrompt(it, draft[it.id])}</p>`
          : `<p class="prompt">${esc(it.prompt)}</p><textarea data-item="${it.id}" maxlength="${it.maxChars}" aria-label="${it.id} 답안">${esc(draft[it.id] || '')}</textarea>
             <div class="muted small"><span data-count="${it.id}">0</span>자 (공백 제외, 최소 ${it.minChars}자)</div>`}
      </section>`).join('')}`;

    const collect = () => {
      const a = {};
      for (const it of u.items) {
        if (it.type === 'blank') { a[it.id] = {}; app.querySelectorAll(`input[data-item="${it.id}"]`).forEach((el) => { a[it.id][el.dataset.blank] = el.value; }); }
        else a[it.id] = app.querySelector(`textarea[data-item="${it.id}"]`).value;
      }
      return a;
    };
    const answered = (a) => u.items.filter((it) => it.type === 'blank' ? Object.values(a[it.id]).every((v) => v.trim()) : a[it.id].trim()).length;
    const savedEl = document.getElementById('saved');
    const showSaved = (iso, prefix) => { savedEl.textContent = iso ? `${prefix || '저장됨'} ${new Date(iso).toLocaleTimeString('ko-KR', { hour12: false })}` : '아직 저장 안 됨'; };
    const refresh = () => {
      const a = collect();
      document.getElementById('progress').textContent = `${answered(a)} / ${u.items.length} 답함`;
      app.querySelectorAll('[data-count]').forEach((el) => { el.textContent = a[el.dataset.count].replace(/\s/g, '').length; });
    };
    let dirty = false, saving = false;
    async function save(prefix) {
      if (saving) return;
      saving = true;
      try { const r = await call('PUT', '/api/drafts/' + unitId, { answers: collect() }); dirty = false; showSaved(r.savedAt, prefix); }
      catch (e) { savedEl.textContent = '저장 실패: ' + e.message; }
      finally { saving = false; }
    }
    showSaved(u.savedAt, '저장됨');
    refresh();
    app.addEventListener('input', onInput);
    function onInput(e) { if (e.target.dataset.item) { dirty = true; savedEl.textContent = '변경됨 · 30초 안에 자동 저장'; refresh(); } }
    const timer = setInterval(() => { if (dirty) save('자동 저장'); }, AUTOSAVE_MS);
    // 탭을 닫을 때도 남은 변경을 보낸다 (keepalive)
    const onHide = () => {
      if (!dirty || window.__API__) { if (dirty) save(); return; }
      fetch('/api/drafts/' + unitId, { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: collect() }) });
    };
    window.addEventListener('pagehide', onHide);
    let submitted = false;
    cleanup = async () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', onHide);
      app.removeEventListener('input', onInput);
      if (dirty && !submitted) await save();
    };
    document.getElementById('save').addEventListener('click', () => save());
    document.getElementById('submit').addEventListener('click', async () => {
      const a = collect();
      const left = u.items.length - answered(a);
      if (!confirm(`${left ? `답하지 않은 항목이 ${left}개 있습니다.\n` : ''}제출하면 고칠 수 없습니다. 제출할까요?`)) return;
      try { await call('POST', '/api/submit/' + unitId, { answers: a }); submitted = true; dirty = false; location.hash = '#/result/' + unitId; }
      catch (e) { alert(e.message); }
    });
  }

  // ── 결과·오답 노트 ───────────────────────────────────
  const ST = { correct: ['정답', 'ok'], partial: ['부분 점수', 'warn'], wrong: ['오답', 'bad'], pending: ['확정 대기', 'warn'] };
  function refsHtml(r) {
    const m = r.module, b = r.book;
    const mod = `학습모듈 「${esc(m.title.replace(/^NCS 학습모듈 /, '').replace(/[「」]/g, ''))}」 p.${m.page}`;
    const bk = `『${esc(b.title)}』 ${b.chapter}장 ${esc(b.chapterTitle)}${b.page ? ` p.${b.page}` : ''}`;
    return `<div class="refs"><span>📘 ${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${mod}</a>` : mod}</span>
      <span>📗 ${bk}${b.url ? ` · <a href="${esc(b.url)}" target="_blank" rel="noopener">${b.chapter}장 실습 도구 열기 ↗</a>` : ''}</span></div>`;
  }
  function resultItem(i) {
    const [label, cls] = ST[i.status];
    let body = '';
    if (i.type === 'blank') {
      body = `<p class="prompt">${esc(i.prompt).replace(/\{\{(\w+)\}\}/g, (m, id) => { const b = i.blanks.find((x) => x.id === id); return `<b>[${esc(b.given || '무응답')}]</b>`; })}</p>
        ${i.blanks.map((b) => `<div class="answer-line small">${b.ok ? '✔' : '✘'} ${esc(b.id)}: 내 답 「${esc(b.given || '무응답')}」 · 정답 「<b>${esc(b.answer)}</b>」${b.synonyms.length ? ` <span class="muted">(인정: ${b.synonyms.map(esc).join(', ')})</span>` : ''}</div>`).join('')}`;
    } else {
      body = `<p class="prompt">${esc(i.prompt)}</p><div class="small muted">내 답</div><div class="given">${esc(i.given || '(무응답)')}</div>
        ${i.criteria ? `<table class="small"><tr><th>루브릭</th><th>점수</th></tr>${i.criteria.map((c) => `<tr><td>${esc(c.desc)}</td><td>${c.score} / ${c.points}</td></tr>`).join('')}</table>${i.comment ? `<p class="small">교수 의견: ${esc(i.comment)}</p>` : ''}`
          : `<p class="small muted">교수가 루브릭으로 확정하면 점수가 나옵니다. 평가 기준: ${i.rubric.map((c) => `${esc(c.desc)}(${c.points})`).join(' · ')}</p>`}
        <details><summary class="small">모범 답안</summary><div class="given">${esc(i.modelAnswer)}</div></details>`;
    }
    return `<section class="card" id="item-${i.id}"><div class="item-head"><b>${i.no}.</b><span class="badge ${cls}">${label}</span>
      <span class="badge">${i.score == null ? '-' : i.score} / ${i.max}</span><span class="muted small">${i.id}</span></div>
      ${body}<p class="small">해설: ${esc(i.explain)}</p>${refsHtml(i.refs)}</section>`;
  }
  async function viewResult(unitId) {
    const r = await call('GET', '/api/results/' + encodeURIComponent(unitId));
    const t = r.totals;
    const wrong = r.items.filter((i) => r.wrongNote.includes(i.id));
    app.innerHTML = `<p><a href="#/units">← 능력단위 선택</a></p>
      <div class="card"><h1>${esc(r.unit.name)} 결과</h1>
        <div class="row"><span class="score-big">${t.score}</span><span>/ ${t.max}점</span>
        ${t.pendingMax ? `<span class="badge warn">서술형 ${t.pendingMax}점 교수 확정 대기</span>` : '<span class="badge ok">채점 완료</span>'}
        <span class="spacer"></span><span class="muted small">제출 ${time(r.submittedAt)}</span></div></div>
      <h2>오답 노트 <span class="badge">${wrong.length}개</span></h2>
      <div class="row"><button type="button" id="dl">오답 노트 내려받기(.md)</button>
        ${wrong.map((i) => `<a href="#/result/${unitId}" data-jump="item-${i.id}" class="small">${i.no}. ${i.id}</a>`).join(' ')}</div>
      ${wrong.length ? wrong.map(resultItem).join('') : '<p class="muted">틀린 항목이 없습니다.</p>'}
      <h2>전체 항목</h2>${r.items.filter((i) => !r.wrongNote.includes(i.id)).map(resultItem).join('')}`;
    document.getElementById('dl').addEventListener('click', async () => {
      const res = await raw('GET', `/api/results/${unitId}/note.md`);
      download(res.text, res.filename || `오답노트_${unitId}.md`);
    });
    app.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); document.getElementById(a.dataset.jump).scrollIntoView({ behavior: 'smooth' }); }));
  }

  // ── 교수: 채점 대기·제출 목록 ────────────────────────
  async function profTabs(active) {
    const units = await call('GET', '/api/prof/units');
    return { units, html: `<div class="tabs"><a href="#/prof" class="${active === 'home' ? 'on' : ''}">채점 대기·제출</a>${units.map((u) => `<a href="#/prof/stats/${u.id}" class="${active === u.id ? 'on' : ''}">정답률: ${esc(u.name)}</a>`).join('')}</div>` };
  }
  async function viewProfHome() {
    const [{ html }, subs] = await Promise.all([profTabs('home'), call('GET', '/api/prof/submissions')]);
    const pending = subs.filter((s) => s.status === 'pending');
    const row = (s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.sid)}</td><td>${esc(s.unitName)}</td><td class="hide-sm">${time(s.submittedAt)}</td>
      <td>${s.total.score} / ${s.total.max}${s.total.pendingMax ? ` <span class="muted">(+${s.total.pendingMax} 대기)</span>` : ''}</td>
      <td>${s.status === 'pending' ? `<a class="btn primary" href="#/prof/grade/${s.id}">채점 (${s.pending.length})</a>` : `<a href="#/prof/grade/${s.id}">보기</a>`}</td></tr>`;
    const head = '<tr><th>제출</th><th>학번</th><th>능력단위</th><th class="hide-sm">제출 시각</th><th>점수</th><th></th></tr>';
    app.innerHTML = `<h1>교수 화면</h1>${html}
      <h2>서술형 채점 대기 <span class="badge ${pending.length ? 'warn' : 'ok'}">${pending.length}건</span></h2>
      ${pending.length ? `<div class="table-wrap"><table>${head}${pending.map(row).join('')}</table></div>` : '<p class="muted">대기 중인 제출이 없습니다.</p>'}
      <div class="row"><h2>전체 제출 <span class="badge">${subs.length}건</span></h2><span class="spacer"></span><button type="button" id="csv">점수 CSV</button></div>
      <div class="table-wrap"><table>${head}${subs.slice().reverse().map(row).join('')}</table></div>`;
    document.getElementById('csv').addEventListener('click', async () => { const r = await raw('GET', '/api/prof/scores.csv'); download(r.text, r.filename || '점수.csv', 'text/csv;charset=utf-8'); });
  }

  // ── 교수: 서술형 채점 ────────────────────────────────
  function highlight(text, words) {
    let h = esc(text);
    const ws = [...new Set(words.filter(Boolean))].sort((a, b) => b.length - a.length);
    for (const w of ws) {
      const re = new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      h = h.replace(re, (m) => `\u0001${m}\u0002`);
    }
    return h.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
  }
  async function viewGrade(id) {
    const s = await call('GET', '/api/prof/submissions/' + encodeURIComponent(id));
    app.innerHTML = `<p><a href="#/prof">← 채점 대기 목록</a></p>
      <div class="card"><h1>${esc(s.id)} · 학번 ${esc(s.sid)} · ${esc(s.unitName)}</h1>
      <div class="row small"><span>제출 ${time(s.submittedAt)}</span><span>빈칸형 자동 채점 ${s.blanks.reduce((a, b) => a + b.score, 0)} / ${s.blanks.reduce((a, b) => a + b.max, 0)}</span>
      <span class="badge ${s.status === 'final' ? 'ok' : 'warn'}">${s.status === 'final' ? '채점 완료' : `서술형 ${s.pending.length}개 대기`}</span></div></div>
      ${s.essays.map((e) => {
        const d = e.draft;
        const words = d.criteria.flatMap((c) => c.groups.map((g) => g.hit));
        return `<form class="card crit" data-item="${e.id}">
          <div class="item-head"><b>${esc(e.id)}</b><span class="badge">${e.max}점</span>${e.final ? `<span class="badge ok">확정 ${e.final.score}점</span>` : '<span class="badge warn">미확정</span>'}
            <span class="badge">초안 ${d.draft}점</span>${d.short ? '<span class="badge bad">최소 글자 수 미달</span>' : ''}</div>
          <p class="prompt">${esc(e.prompt)}</p>
          <div class="small muted">학생 답안 (${d.chars}자) — 초안이 찾은 키워드 표시</div>
          <div class="given">${highlight(e.answer || '(무응답)', words)}</div>
          <table><tr><th>루브릭 기준</th><th>찾은 키워드</th><th>초안</th><th>확정</th></tr>
          ${d.criteria.map((c) => `<tr><td>${esc(c.desc)}</td>
            <td class="small">${c.groups.map((g) => g.hit ? `<mark>${esc(g.hit)}</mark>` : `<span class="muted">✘ ${esc(g.alts.slice(0, 3).join('/'))}…</span>`).join(' · ')}</td>
            <td>${c.score} / ${c.points}</td>
            <td><input type="number" name="${c.id}" min="0" max="${c.points}" step="0.5" required value="${e.final ? e.final.criteria[c.id] : c.score}" aria-label="${esc(c.desc)} 확정 점수"> / ${c.points}</td></tr>`).join('')}
          </table>
          <label class="small" for="cm-${e.id}">학생에게 보일 의견</label>
          <textarea id="cm-${e.id}" name="comment" maxlength="500" class="short">${esc(e.final ? e.final.comment : '')}</textarea>
          <details class="small"><summary>모범 답안</summary><div class="given">${esc(e.modelAnswer)}</div></details>
          <div class="row"><span class="small">합계 <b data-sum>0</b> / ${e.max}</span><span class="spacer"></span><span class="small muted" data-msg role="status"></span>
            <button type="submit" class="primary">${e.final ? '다시 확정' : '확정'}</button></div></form>`;
      }).join('')}`;
    app.querySelectorAll('form.crit').forEach((f) => {
      const sum = () => { f.querySelector('[data-sum]').textContent = [...f.querySelectorAll('input[type=number]')].reduce((a, i) => a + (Number(i.value) || 0), 0); };
      sum(); f.addEventListener('input', sum);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const scores = {};
        f.querySelectorAll('input[type=number]').forEach((i) => { scores[i.name] = Number(i.value); });
        try {
          await call('POST', `/api/prof/submissions/${id}/confirm`, { itemId: f.dataset.item, scores, comment: f.comment.value });
          await viewGrade(id);
          const next = app.querySelector('.badge.warn') && app.querySelector('form.crit .badge.warn');
          (next ? next.closest('form') : app).scrollIntoView({ behavior: 'smooth' });
        } catch (e) { f.querySelector('[data-msg]').textContent = e.message; }
      });
    });
  }

  // ── 교수: 항목별 정답률 ──────────────────────────────
  async function viewStats(unitId) {
    const { units, html } = await profTabs(unitId);
    if (!unitId) { location.replace('#/prof/stats/' + units[0].id); return; }
    const st = await call('GET', '/api/prof/stats/' + encodeURIComponent(unitId));
    const opt = { threshold: 0.6, minN: 3 };
    try { Object.assign(opt, JSON.parse(localStorage.getItem('stats-opt') || '{}')); } catch (e) { /* 저장소 없음 */ }
    app.innerHTML = `<h1>항목별 정답률</h1>${html}
      <div class="card row small">
        <label>정답률 기준 <input id="th" type="number" min="0" max="100" step="5" class="w5" value="${Math.round(opt.threshold * 100)}">% 미만</label>
        <label>최소 응답 <input id="mn" type="number" min="1" step="1" class="w4" value="${opt.minN}">건</label>
        <label>학기 <input id="sem" class="w9" value="${esc(nextSemester())}"></label>
        <span class="spacer"></span><button type="button" id="mk" class="primary">SPEC.md 반영안 만들기</button></div>
      <p class="muted small">${esc(st.unit.name)} · 제출 ${st.submissions}건 · 정답률 = 항목 득점/배점의 평균(서술형은 확정분만) · 변별도 = 상위 27%(${st.groupSize}명)와 하위 27% 정답률 차 · 붉은 행은 기준 미달</p>
      <div class="table-wrap"><table id="tbl"></table></div>
      <div id="spec"></div>`;
    const draw = () => {
      const th = Number(document.getElementById('th').value) / 100, mn = Number(document.getElementById('mn').value);
      try { localStorage.setItem('stats-opt', JSON.stringify({ threshold: th, minN: mn })); } catch (e) { /* 무시 */ }
      document.getElementById('tbl').innerHTML = `<tr><th>#</th><th>항목</th><th>응답</th><th>정답률</th><th>변별도</th><th>관찰</th><th class="hide-sm">복습 위치</th></tr>
        ${st.items.map((it) => {
          const low = it.n >= mn && it.rate != null && it.rate < th;
          const obs = it.type === 'blank'
            ? it.blanks.map((b) => `<div>${esc(b.id)} ${pct(b.rate)}${b.topWrong.length ? ` · 오답 ${b.topWrong.map((w) => `「${esc(w.text)}」×${w.count}`).join(' ')}` : ''}</div>`).join('')
            : it.criteria.map((c) => `<div>${esc(c.desc)} ${pct(c.rate)}</div>`).join('') + (it.draftGap != null ? `<div class="muted">초안↔확정 평균 차 ${it.draftGap.toFixed(1)}점</div>` : '');
          const D = it.discrimination;
          return `<tr class="${low ? 'low' : ''}"><td>${it.no}</td><td><b>${esc(it.id)}</b> <span class="badge">${it.type === 'blank' ? '빈칸' : '서술'}</span><div class="small muted">${esc(it.prompt.replace(/\{\{\w+\}\}/g, '(  )').slice(0, 60))}…</div></td>
            <td>${it.n}${it.pending ? `<div class="small muted">+${it.pending} 대기</div>` : ''}</td>
            <td><b>${pct(it.rate)}</b>${bar(it.rate, th)}</td>
            <td>${D == null ? '-' : `${D.toFixed(2)}${D < 0.2 ? ' <span class="badge bad">낮음</span>' : ''}`}</td>
            <td class="small">${obs}</td><td class="small hide-sm">p.${it.refs.module.page}<br>${it.refs.book.chapter}장</td></tr>`;
        }).join('')}`;
      setBars(document.getElementById('tbl'));
    };
    draw();
    document.getElementById('th').addEventListener('input', draw);
    document.getElementById('mn').addEventListener('input', draw);
    const spec = async (write) => {
      const body = { threshold: Number(document.getElementById('th').value) / 100, minN: Number(document.getElementById('mn').value), semester: document.getElementById('sem').value, write };
      const r = await call('POST', '/api/prof/spec', body);
      const box = document.getElementById('spec');
      box.innerHTML = `<h2>SPEC.md 반영안 <span class="badge ${r.count ? 'warn' : 'ok'}">${r.count}개 항목 (전체 능력단위)</span></h2>
        ${r.written ? `<p class="badge ok">${esc(r.path)}에 반영했습니다 (자동 생성 구역만 교체)</p>` : ''}
        <div class="row">${r.canWrite ? '<button type="button" id="wr" class="primary">SPEC.md에 쓰기</button>' : '<span class="small muted">데모에서는 파일에 쓰지 않고 내려받기만 합니다.</span>'}
        <button type="button" id="dlspec">내려받기</button></div><pre class="md">${esc(r.markdown)}</pre>`;
      const wr = document.getElementById('wr');
      if (wr) wr.addEventListener('click', () => spec(true));
      document.getElementById('dlspec').addEventListener('click', () => download(r.markdown, 'SPEC_반영안.md'));
      box.scrollIntoView({ behavior: 'smooth' });
    };
    document.getElementById('mk').addEventListener('click', () => spec(false).catch((e) => alert(e.message)));
  }
  function nextSemester() {
    const d = new Date(), y = d.getFullYear(), m = d.getMonth() + 1;
    return m <= 6 ? `${y}학년도 2학기` : `${y + 1}학년도 1학기`;
  }

  // ── 시작 ─────────────────────────────────────────────
  (async function start() {
    if (window.DEMO) {
      const b = document.getElementById('demo-banner');
      b.hidden = false;
      b.innerHTML = '데모 모드: 서버 없이 브라우저 안에서 13장 종합 점검 + 14장 CTF + 15장 룰 배틀 로직이 돕니다(실제 운영은 <code>node server.js</code>). 학번 아무거나(숫자 8~10자리) · 교수 비밀번호 <b>demo</b> · 가상 학생 24명, CTF 6팀, 룰 배틀 10명 <button type="button" id="reset">데모 초기화</button>';
      document.getElementById('reset').addEventListener('click', () => { window.__DEMO_RESET__(); location.hash = '#/login'; location.reload(); });
    }
    try { me = await call('GET', '/api/me'); } catch (e) { me = { role: null }; }
    renderWho();
    route();
  })();
})();
