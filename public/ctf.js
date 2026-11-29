// 14장 CTF 화면: 참가자(문제·배포·플래그·제보함·수정·점수판) / 관리자(운영·문제 등록·배포·판정·재확인)
// app.js(13장)의 라우터가 #/ctf/... 를 여기로 넘긴다.
(function () {
  'use strict';
  const STATUS = ['접수', '검토 중', '확인됨', '수정 완료', '종결'];
  const RISK = { 상: { 상: '긴급', 중: '높음', 하: '보통' }, 중: { 상: '높음', 중: '보통', 하: '낮음' }, 하: { 상: '보통', 중: '낮음', 하: '낮음' } };
  const GRADE_CLS = { 긴급: 'bad', 높음: 'bad', 보통: 'warn', 낮음: '' };
  let X; // app.js가 넘겨 준 도구: me, app, call, raw, esc, download, time, fail, setCleanup
  const e = (s) => X.esc(s);
  const md = (t) => e(t).split(/\n{2,}/).map((p) => `<p>${p.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>')}</p>`).join('');
  const fmt = (t) => (t ? new Date(t).toLocaleString('ko-KR', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
  const steps = (st) => `<div class="steps" aria-label="진행 상태 ${STATUS[st]}">${STATUS.map((n, i) => `<span class="${i < st ? 'done' : i === st ? 'now' : ''}">${i + 1}. ${n}</span>`).join('')}</div>`;
  const grade = (g) => `<span class="badge ${GRADE_CLS[g] || ''}">${e(g)}</span>`;
  const tabs = (items, on) => `<div class="tabs">${items.map(([h, l]) => `<a href="${h}" class="${h === on ? 'on' : ''}">${l}</a>`).join('')}</div>`;
  const evSrc = (id) => (window.__EVIDENCE__ ? window.__EVIDENCE__(id) : `/api/ctf/evidence/${encodeURIComponent(id)}`);
  const val = (id) => document.getElementById(id).value;
  const msg = (id, t, ok) => { const el = document.getElementById(id); if (el) { el.textContent = t; el.className = ok ? 'small ok-text' : 'err small'; } };

  async function route(parts, tools) {
    X = tools;
    if (X.me.role === 'prof') {
      const p0 = parts[0] === 'admin' ? parts[1] : parts[0];
      if (p0 === 'board') return viewBoard(true);
      if (p0 === 'deploy') return viewDeploy();
      if (p0 === 'reports') return parts[2] ? viewAdminReport(parts[2]) : viewAdminReports();
      if (p0 === 'c') return viewChallengeForm(parts[2]);
      return viewAdminHome();
    }
    const me = await X.call('GET', '/api/ctf/me');
    if (!me.team) return viewTeam(me);
    if (parts[0] === 'c') return viewChallenge(parts[1], me);
    if (parts[0] === 'reports') return parts[1] === 'new' ? viewReportForm(new URLSearchParams(location.hash.split('?')[1] || '').get('cid')) : parts[1] ? viewReport(parts[1]) : viewReports();
    if (parts[0] === 'board') return viewBoard(false);
    return viewChallenges(me);
  }
  const playerTabs = (on) => tabs([['#/ctf', '문제'], ['#/ctf/reports', '제보함'], ['#/ctf/board', '점수판']], on);
  const adminTabs = (on) => tabs([['#/ctf/admin', '운영'], ['#/ctf/admin/reports', '제보 판정'], ['#/ctf/admin/deploy', '배포'], ['#/ctf/admin/board', '점수판']], on);

  // ── 참가자 ──────────────────────────────────────────
  function viewTeam(me) {
    X.app.innerHTML = `<h1>CTF 참가</h1><p class="muted">13장 종합 점검 서버를 비롯한 문제를 팀으로 공략합니다(최대 ${me.config.teamMax}명). 팀마다 인스턴스와 플래그가 다릅니다.</p>
      <div class="grid"><form class="card" id="cf"><h2>팀 만들기</h2><label for="tn">팀 이름 (2~20자)</label><input id="tn" maxlength="20" required><button class="primary" type="submit">만들기</button></form>
      <form class="card" id="jf"><h2>팀 참가</h2><label for="jc">참가 코드 (6자)</label><input id="jc" maxlength="6" required autocomplete="off"><button class="primary" type="submit">참가</button></form></div>
      <p class="err" id="m" role="alert"></p>`;
    const go = (path, body) => async (ev) => { ev.preventDefault(); try { await X.call('POST', path, body()); route([], X); } catch (err) { msg('m', err.message); } };
    document.getElementById('cf').addEventListener('submit', go('/api/ctf/team/create', () => ({ name: val('tn') })));
    document.getElementById('jf').addEventListener('submit', go('/api/ctf/team/join', () => ({ code: val('jc') })));
  }
  async function viewChallenges(me) {
    const r = await X.call('GET', '/api/ctf/challenges');
    const t = me.team;
    X.app.innerHTML = `<h1>CTF</h1>${playerTabs('#/ctf')}
      <div class="card"><dl class="kv"><dt>팀</dt><dd><b>${e(t.name)}</b> · 참가 코드 <span class="mono">${e(t.code)}</span> · 팀원 ${t.members.map(e).join(', ')}</dd>
        <dt>우리 팀 인스턴스</dt><dd class="mono">${e(t.instance)}</dd></dl></div>
      ${r.challenges.map((c) => `<a class="card chal-card" href="#/ctf/c/${c.id}"><div class="row"><b>${e(c.title)}</b><span class="badge">${e(c.unit)}</span><span class="spacer"></span><span class="tot">${c.points}</span></div>
        <p class="small muted">${e(c.summary)}</p>
        <div class="row small"><span class="mono">${e(c.repoUrl)} @ ${e(c.version)}</span><span class="spacer"></span><span class="muted">${c.solves}팀 해결</span>
          ${c.solved ? (c.fullCredit ? '<span class="badge ok">✔ 해결 · 전액</span>' : '<span class="badge warn">✔ 해결 · 제보서 확인 전 절반</span>') : ''}
          ${c.reports.length ? `<span class="badge">제보 ${c.reports.length}</span>` : ''}</div></a>`).join('')}`;
  }
  async function viewChallenge(cid, me) {
    const c = await X.call('GET', '/api/ctf/challenges/' + encodeURIComponent(cid));
    X.app.innerHTML = `<p><a href="#/ctf">← 문제 목록</a></p><article class="card">
      <div class="row"><h1>${e(c.title)}</h1><span class="badge">${e(c.unit)}</span><span class="spacer"></span><span class="tot">${c.points}점</span></div>
      <dl class="kv"><dt>취약 버전 저장소</dt><dd><a href="${e(c.repoUrl)}" target="_blank" rel="noopener">${e(c.repoUrl)}</a> · 버전 <span class="mono">${e(c.version)}</span></dd>
        <dt>우리 팀 인스턴스</dt><dd class="mono">${e(c.instance)}</dd>
        ${c.book ? `<dt>책</dt><dd>『${e(c.book.book)}』 ${c.book.chapter}장 ${e(c.book.title)} p.${c.book.page}${c.book.url ? ` · <a href="${e(c.book.url)}" target="_blank" rel="noopener">실습 도구 ↗</a>` : ''}</dd>` : ''}</dl>
      <div class="desc">${md(c.description)}</div>
      <h2>플래그 제출</h2>
      ${c.solved ? `<p><span class="badge ok">✔ ${e(c.solved.by)}님이 ${fmt(c.solved.at)}에 풀었습니다</span> ${c.fullCredit ? '<span class="badge ok">전액 인정</span>' : '<span class="badge warn">제보서가 유효 판정을 받으면 나머지 절반이 더해집니다</span>'}</p>`
        : `<form id="ff" class="row"><input id="flag" placeholder="NCS{...}" autocomplete="off" maxlength="200" class="grow" aria-label="플래그"><button class="primary" type="submit">제출</button></form><p class="small muted">플래그는 팀마다 다릅니다. 문제마다 1분에 5번까지 제출할 수 있습니다.</p>`}
      <p id="res" role="status"></p>
      <h2>우리 팀 제보 <a class="btn small" href="#/ctf/reports/new?cid=${c.id}">+ 제보서 쓰기</a></h2>
      ${c.reports.length ? `<ul>${c.reports.map((r) => `<li><a href="#/ctf/reports/${r.id}">${e(r.id)} ${e(r.title)}</a> · ${e(r.status)}${r.verdict ? ` (${e(r.verdict)})` : ''}</li>`).join('')}</ul>` : '<p class="muted small">아직 없습니다.</p>'}
    </article>`;
    const ff = document.getElementById('ff');
    if (ff) ff.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const res = document.getElementById('res');
      try {
        const r = await X.call('POST', `/api/ctf/challenges/${c.id}/submit`, { flag: val('flag') });
        res.innerHTML = `<span class="badge ${r.correct ? 'ok' : 'bad'}">${e(r.message)}</span>`;
        if (r.correct) setTimeout(() => viewChallenge(cid, me), 1500);
      } catch (err) { res.innerHTML = `<span class="badge bad">${e(err.message)}</span>`; }
    });
  }

  function reportFields(r) {
    r = r || { risk: { likelihood: '중', impact: '중', reason: '' } };
    const sel = (id, v) => `<select id="${id}">${['상', '중', '하'].map((x) => `<option ${x === v ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
    return `<label>제목 (5~100자)<input id="r-title" maxlength="100" value="${e(r.title || '')}"></label>
      <label>재현 절차 — 번호를 붙여 한 줄에 한 단계, 요청 경로·메서드·파라미터를 구체적으로<textarea id="r-steps" rows="6">${e(r.steps || '1. \n2. \n3. ')}</textarea></label>
      <label>영향 — 무엇이 어떤 피해를 입는가(기밀성·무결성·가용성)<textarea id="r-impact" rows="3">${e(r.impact || '')}</textarea></label>
      <div class="split"><label>가능성${sel('r-like', r.risk.likelihood)}</label><label>영향도${sel('r-imp', r.risk.impact)}</label><label>리스크 등급<output id="r-grade" class="tot">${RISK[r.risk.likelihood][r.risk.impact]}</output></label><label>CWE (선택)<input id="r-cwe" placeholder="CWE-639" value="${e(r.cwe || '')}"></label></div>
      <label>등급 근거<textarea id="r-reason" rows="2">${e(r.risk.reason || '')}</textarea></label>`;
  }
  const readFields = () => ({ title: val('r-title'), steps: val('r-steps'), impact: val('r-impact'), cwe: val('r-cwe'), risk: { likelihood: val('r-like'), impact: val('r-imp'), reason: val('r-reason') } });
  function bindGrade() { const up = () => { document.getElementById('r-grade').textContent = RISK[val('r-like')][val('r-imp')]; }; document.getElementById('r-like').addEventListener('change', up); document.getElementById('r-imp').addEventListener('change', up); }
  async function viewReportForm(cid) {
    const list = await X.call('GET', '/api/ctf/challenges');
    X.app.innerHTML = `<p><a href="#/ctf/reports">← 제보함</a></p><form class="card form-grid" id="rf"><h1>결함 제보서</h1>
      <label>문제<select id="r-cid">${list.challenges.map((c) => `<option value="${c.id}" ${c.id === cid ? 'selected' : ''}>${e(c.title)}</option>`).join('')}</select></label>
      ${reportFields()}<div class="row"><button class="primary" type="submit">제보</button><span id="m" role="alert"></span></div>
      <p class="small muted">제보 뒤 증거 화면(PNG·JPEG, 1MB 이하)을 붙일 수 있습니다. 검토가 시작되기 전까지 고칠 수 있습니다.</p></form>`;
    bindGrade();
    document.getElementById('rf').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { const r = await X.call('POST', '/api/ctf/reports', Object.assign({ cid: val('r-cid') }, readFields())); location.hash = '#/ctf/reports/' + r.id; } catch (err) { msg('m', err.message); }
    });
  }
  async function viewReports() {
    const list = await X.call('GET', '/api/ctf/reports');
    X.app.innerHTML = `<h1>CTF</h1>${playerTabs('#/ctf/reports')}<div class="row"><h2>우리 팀 제보함</h2><span class="spacer"></span><a class="btn primary" href="#/ctf/reports/new">+ 제보서 쓰기</a></div>
      ${list.length ? `<div class="table-wrap"><table><tr><th>번호</th><th>제목</th><th>문제</th><th>등급</th><th>상태</th><th>품질</th><th>방어</th></tr>${list.map((r) => `<tr><td>${e(r.id)}</td><td><a href="#/ctf/reports/${r.id}">${e(r.title)}</a></td><td class="small">${e(r.challenge)}</td><td>${grade(r.risk.gradeFinal || r.risk.grade)}</td><td>${e(r.statusName)}${r.verdict ? ` <span class="small muted">(${e(r.verdict)})</span>` : ''}</td><td>${r.quality.final != null ? r.quality.final : `초안 ${r.quality.draft.total}`} / 10</td><td>${r.defense || '-'}</td></tr>`).join('')}</table></div>` : '<p class="muted">아직 제보가 없습니다.</p>'}`;
  }
  function reportBody(r) {
    return `${steps(r.status)}
      <dl class="kv"><dt>문제</dt><dd>${e(r.challenge)}</dd><dt>제보</dt><dd>${e(r.team)} · ${e(r.sid)} · ${fmt(r.createdAt)}</dd>
        <dt>리스크</dt><dd>${grade(r.risk.grade)} 가능성 ${e(r.risk.likelihood)} × 영향 ${e(r.risk.impact)}${r.risk.gradeFinal && r.risk.gradeFinal !== r.risk.grade ? ` → 판정 ${grade(r.risk.gradeFinal)}` : ''} ${r.cwe ? `· <span class="mono">${e(r.cwe)}</span>` : ''}</dd>
        <dt>등급 근거</dt><dd>${e(r.risk.reason) || '<span class="muted">없음</span>'}</dd>${r.verdict ? `<dt>판정</dt><dd>${e(r.verdict)}${r.vulnKey ? ` · 결함 <span class="mono">${e(r.vulnKey)}</span>` : ''}</dd>` : ''}</dl>
      <h3>재현 절차</h3><div class="given">${e(r.steps)}</div><h3>영향</h3><div class="given">${e(r.impact)}</div>
      <h3>증거 화면 (${r.evidence.length})</h3><div class="ev">${r.evidence.map((x) => `<a href="${e(evSrc(x.id))}" target="_blank" rel="noopener"><img src="${e(evSrc(x.id))}" alt="증거 ${e(x.name)}"></a>`).join('') || '<span class="muted small">없음</span>'}</div>
      <h3>제보서 품질 ${r.quality.final != null ? `확정 <b>${r.quality.final}</b>` : `초안 <b>${r.quality.draft.total}</b>`} / 10</h3>
      <ul class="small">${r.quality.draft.items.map((i) => `<li>${i.got >= i.points ? '✔' : i.got > 0 ? '△' : '✘'} ${e(i.label)} (${i.got}/${i.points})</li>`).join('')}</ul>
      ${r.fixes.length ? `<h3>수정 제출</h3><ul class="small">${r.fixes.map((f) => `<li>${fmt(f.at)} <a href="${e(f.url)}" target="_blank" rel="noopener">${e(f.url)}</a> — ${e(f.summary)}</li>`).join('')}</ul>` : ''}
      ${r.rechecks.length ? `<h3>재확인</h3><ul class="small">${r.rechecks.map((k) => `<li>${fmt(k.at)} ${k.pass ? '<span class="badge ok">통과</span>' : '<span class="badge bad">실패</span>'} ${e(k.note)}</li>`).join('')}</ul>` : ''}
      ${r.defense ? `<p><span class="badge ok">방어 점수 ${r.defense}</span></p>` : ''}
      <details><summary class="small">처리 이력</summary><ul class="small">${r.history.map((h) => `<li>${fmt(h.at)} ${e(h.from || '')}${h.from ? ' → ' : ''}${e(h.to)} · ${e(h.by)} ${e(h.note)}</li>`).join('')}</ul></details>`;
  }
  async function viewReport(id) {
    const r = await X.call('GET', '/api/ctf/reports/' + encodeURIComponent(id));
    X.app.innerHTML = `<p><a href="#/ctf/reports">← 제보함</a></p><article class="card"><h1>${e(r.id)} ${e(r.title)}</h1>${reportBody(r)}
      ${r.status <= 2 && r.evidence.length < 5 ? `<h3>증거 화면 추가</h3><div class="row"><input type="file" id="evf" accept="image/png,image/jpeg"><button type="button" id="evb">올리기</button><span id="em" role="status"></span></div>` : ''}
      ${r.status === 0 ? `<h3>고치기 (검토 시작 전까지)</h3><form class="form-grid" id="uf">${reportFields(r)}<div class="row"><button type="submit">저장</button><span id="um" role="alert"></span></div></form>` : ''}
      ${r.status === 2 ? `<h3>수정 제출</h3><p class="small muted">팀 사본에서 결함을 고친 커밋(또는 PR) 주소와 고친 내용을 적으세요. 관리자가 재확인합니다. 확인된 뒤 빨리 고칠수록 방어 점수가 높습니다.</p>
        <form class="form-grid" id="xf"><label>커밋·PR 주소<input id="x-url" placeholder="https://github.com/…/commit/…"></label><label>고친 내용<textarea id="x-sum" rows="3"></textarea></label><div class="row"><button class="primary" type="submit">수정 제출</button><span id="xm" role="alert"></span></div></form>` : ''}
    </article>`;
    const evb = document.getElementById('evb');
    if (evb) evb.addEventListener('click', () => {
      const f = document.getElementById('evf').files[0];
      if (!f) return msg('em', '파일을 고르세요');
      if (f.size > 1048576) return msg('em', '1MB 이하만 올릴 수 있습니다');
      const fr = new FileReader();
      fr.onload = async () => { try { await X.call('POST', `/api/ctf/reports/${id}/evidence`, { name: f.name, dataUrl: fr.result }); viewReport(id); } catch (err) { msg('em', err.message); } };
      fr.readAsDataURL(f);
    });
    const uf = document.getElementById('uf');
    if (uf) { bindGrade(); uf.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await X.call('PUT', '/api/ctf/reports/' + id, readFields()); viewReport(id); } catch (err) { msg('um', err.message); } }); }
    const xf = document.getElementById('xf');
    if (xf) xf.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await X.call('POST', `/api/ctf/reports/${id}/fix`, { url: val('x-url'), summary: val('x-sum') }); viewReport(id); } catch (err) { msg('xm', err.message); } });
  }

  async function viewBoard(admin) {
    const draw = async () => {
      const sb = await X.call('GET', '/api/ctf/scoreboard');
      X.app.innerHTML = `<h1>CTF 점수판</h1>${admin ? adminTabs('#/ctf/admin/board') : playerTabs('#/ctf/board')}
        <div class="table-wrap"><table><tr><th>순위</th><th>팀</th><th>공격(플래그)</th><th>보고(제보서)</th><th>방어(수정)</th><th>합계</th><th class="hide-sm">해결 / 절반 인정</th><th class="hide-sm">유효 제보 / 수정 완료</th></tr>
        ${sb.teams.map((t) => `<tr><td>${t.rank}</td><td><b>${e(t.name)}</b> <span class="small muted">${t.members}명</span></td><td>${t.attack}</td><td>${t.report}</td><td>${t.defense}</td><td class="tot">${t.total}</td><td class="hide-sm">${t.solves} / ${t.halfCredit}</td><td class="hide-sm">${t.validReports} / ${t.fixed}</td></tr>`).join('')}</table></div>
        <p class="small muted">공격 = 플래그 배점(유효 판정 제보서가 없으면 절반) · 보고 = 유효 제보서 품질(0~10) × 5 · 방어 = 확인된 결함을 고쳐 재확인을 통과하면 100점, 확인 후 수정 제출까지 걸린 시간에 따라 줄어듦(최소 20점) · 동점이면 마지막 득점이 빠른 팀 위 · 30초마다 새로 고침</p>`;
    };
    await draw();
    const t = setInterval(() => draw().catch(() => {}), 30000);
    X.setCleanup(() => clearInterval(t));
  }

  // ── 관리자 ──────────────────────────────────────────
  const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  async function viewAdminHome() {
    const o = await X.call('GET', '/api/ctf/admin/overview');
    const c = o.config;
    X.app.innerHTML = `<h1>CTF 운영</h1>${adminTabs('#/ctf/admin')}
      <div class="row small">${o.counts.reports.map((x) => `<span class="badge">${e(x.status)} ${x.n}</span>`).join('')}<span class="spacer"></span><a class="btn" href="#/ctf/admin/reports">제보 판정 →</a></div>
      <form class="card grid-form" id="cfg"><h2>대회 설정</h2>
        <label>시작<input type="datetime-local" id="c-start" value="${toLocal(c.start)}"></label><label>종료<input type="datetime-local" id="c-end" value="${toLocal(c.end)}"></label>
        <label>팀 정원<input type="number" id="c-max" min="1" max="10" value="${c.teamMax}"></label><label>수정 기한(시간)<input type="number" id="c-fix" min="1" max="720" value="${c.fixWindowHours}"></label>
        <label>인스턴스 주소 틀 ({team}, {port})<input id="c-tpl" value="${e(c.instanceTemplate)}"></label><label>첫 팀 포트<input type="number" id="c-port" value="${c.basePort}"></label>
        <div class="row"><button class="primary" type="submit">저장</button><span id="m" role="alert"></span></div></form>
      <div class="row"><h2>문제</h2><span class="spacer"></span><a class="btn primary" href="#/ctf/admin/c/new">+ 문제 등록</a></div>
      <div class="table-wrap"><table><tr><th>문제</th><th>저장소 @ 버전</th><th>배점</th><th>공개</th><th>해결</th><th>제출</th><th>제보</th></tr>
      ${o.challenges.map((x) => `<tr><td><a href="#/ctf/admin/c/${x.id}"><b>${e(x.title)}</b></a><div class="small muted">${e(x.id)} · ${e(x.unit)} · ${x.chapter}장</div></td><td class="small mono">${e(x.repoUrl)}<br>@ ${e(x.version)}</td><td>${x.points}</td><td>${x.published ? '<span class="badge ok">공개</span>' : '<span class="badge">비공개</span>'}</td><td>${x.solves} <span class="small muted">(${Math.round(x.solveRate * 100)}%)</span></td><td>${x.attempts}</td><td>${x.reports}</td></tr>`).join('')}</table></div>
      <h2>다른 팀 플래그 제출 <span class="badge ${o.shares.length ? 'bad' : ''}">${o.shares.length}</span></h2>
      <p class="small muted">플래그는 팀마다 다르므로, 다른 팀의 플래그를 냈다면 플래그를 주고받았다는 강한 단서입니다.</p>
      ${o.shares.length ? `<div class="table-wrap"><table><tr><th>시각</th><th>제출 팀</th><th>제출자</th><th>문제</th><th>플래그 주인 팀</th></tr>${o.shares.map((s) => `<tr><td>${fmt(s.at)}</td><td>${e(s.team)}</td><td>${e(s.sid)}</td><td>${e(s.cid)}</td><td>${e(s.owner)}</td></tr>`).join('')}</table></div>` : ''}`;
    document.getElementById('cfg').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const iso = (v) => (v ? new Date(v).toISOString() : null);
      try { await X.call('PUT', '/api/ctf/admin/config', { start: iso(val('c-start')), end: iso(val('c-end')), teamMax: val('c-max'), fixWindowHours: val('c-fix'), instanceTemplate: val('c-tpl'), basePort: val('c-port') }); viewAdminHome(); } catch (err) { msg('m', err.message); }
    });
  }
  async function viewChallengeForm(id) {
    const isNew = !id || id === 'new';
    const c = isNew ? { id: '', title: '', unit: '', chapter: 13, points: 300, summary: '', description: '', repoUrl: 'https://github.com/', version: 'v1.0-ctf', flagEnv: 'CTF_FLAG', vulns: [], writeup: '', published: false } : await X.call('GET', `/api/ctf/admin/challenges/${encodeURIComponent(id)}/writeup`).then(async (w) => Object.assign((await X.call('GET', '/api/ctf/admin/overview')).challenges.find((x) => x.id === id), { writeup: w.writeup }));
    X.app.innerHTML = `<p><a href="#/ctf/admin">← 운영</a></p><form class="card form-grid" id="chf"><h1>${isNew ? '문제 등록' : '문제 수정: ' + e(c.title)}</h1>
      <div class="split"><label>id (영문 소문자·숫자·하이픈)<input id="f-id" value="${e(c.id)}" ${isNew ? '' : 'disabled'}></label><label>제목<input id="f-title" value="${e(c.title)}"></label><label>NCS 능력단위<input id="f-unit" value="${e(c.unit)}"></label><label>책의 장<input type="number" id="f-ch" min="0" max="15" value="${c.chapter}"></label><label>배점<input type="number" id="f-pts" min="50" max="1000" value="${c.points}"></label></div>
      <label>취약 버전 저장소 주소<input id="f-repo" value="${e(c.repoUrl)}"></label>
      <div class="split"><label>버전(태그·브랜치)<input id="f-ver" value="${e(c.version)}"></label><label>플래그 환경 변수 이름<input id="f-env" value="${e(c.flagEnv)}"></label><label>공개<select id="f-pub"><option value="0" ${c.published ? '' : 'selected'}>비공개</option><option value="1" ${c.published ? 'selected' : ''}>공개</option></select></label></div>
      <label>한 줄 소개<input id="f-sum" value="${e(c.summary)}"></label>
      <label>문제 설명 (참가자에게 보임)<textarea id="f-desc" rows="6">${e(c.description)}</textarea></label>
      <label>결함 목록 (비공개, 한 줄에 "key | 제목 | CWE-번호") — 제보서 판정 때 연결<textarea id="f-vulns" rows="4" class="mono">${e((c.vulns || []).map((v) => `${v.key} | ${v.title} | ${v.cwe}`).join('\n'))}</textarea></label>
      <label>비공개 정답 설명서 (관리자만, 참가자 API로 나가지 않음)<textarea id="f-wu" rows="10" class="mono">${e(c.writeup)}</textarea></label>
      <div class="row"><button class="primary" type="submit">${isNew ? '등록' : '저장'}</button><span id="m" role="alert"></span></div></form>`;
    document.getElementById('chf').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const vulns = val('f-vulns').split('\n').map((l) => l.split('|').map((s) => s.trim())).filter((x) => x[0]).map(([key, title, cwe]) => ({ key, title, cwe }));
      const body = { title: val('f-title'), unit: val('f-unit'), chapter: Number(val('f-ch')), points: Number(val('f-pts')), repoUrl: val('f-repo'), version: val('f-ver'), flagEnv: val('f-env'), published: val('f-pub') === '1', summary: val('f-sum'), description: val('f-desc'), vulns, writeup: val('f-wu') };
      try {
        if (isNew) await X.call('POST', '/api/ctf/admin/challenges', Object.assign({ id: val('f-id') }, body));
        else await X.call('PUT', '/api/ctf/admin/challenges/' + c.id, body);
        location.hash = '#/ctf/admin';
      } catch (err) { msg('m', err.message); }
    });
  }
  async function viewDeploy() {
    const d = await X.call('GET', '/api/ctf/admin/deploy');
    X.app.innerHTML = `<h1>배포</h1>${adminTabs('#/ctf/admin/deploy')}
      <p class="small muted">팀마다 인스턴스 하나를 띄우고, 아래 환경 변수로 팀별 플래그를 넣습니다. 이 화면은 관리자만 볼 수 있습니다. 플래그는 대회 비밀값과 팀 ID로 계산(HMAC-SHA256)하므로 다시 만들어도 같습니다.</p>
      ${d.length ? d.map((t) => `<div class="card"><div class="row"><b>${e(t.team)}</b><span class="small muted">${e(t.id)}</span><span class="spacer"></span><span class="mono small">${e(t.instance)}</span></div>
        ${t.targets.map((g) => `<div class="small muted">${e(g.repo)}</div><pre class="md">${e(g.env.join(' ') + ' PORT=' + t.port + ' node server.js')}</pre>`).join('')}</div>`).join('') : '<p class="muted">아직 팀이 없습니다.</p>'}`;
  }
  async function viewAdminReports() {
    const f = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || '';
    const list = await X.call('GET', '/api/ctf/admin/reports' + (f !== '' ? '?status=' + f : ''));
    X.app.innerHTML = `<h1>제보 판정</h1>${adminTabs('#/ctf/admin/reports')}
      <div class="tabs"><a href="#/ctf/admin/reports" class="${f === '' ? 'on' : ''}">전체</a>${STATUS.map((n, i) => `<a href="#/ctf/admin/reports?status=${i}" class="${f === String(i) ? 'on' : ''}">${n}</a>`).join('')}</div>
      ${list.length ? `<div class="table-wrap"><table><tr><th>번호</th><th>팀</th><th>제목</th><th>등급</th><th>상태</th><th>품질 초안</th><th>제보</th></tr>${list.map((r) => `<tr><td>${e(r.id)}</td><td>${e(r.team)}</td><td><a href="#/ctf/admin/reports/${r.id}">${e(r.title)}</a><div class="small muted">${e(r.challenge)}</div></td><td>${grade(r.risk.grade)}</td><td>${e(r.statusName)}${r.verdict ? ` (${e(r.verdict)})` : ''}</td><td>${r.quality.draft.total}</td><td class="small">${fmt(r.createdAt)}</td></tr>`).join('')}</table></div>` : '<p class="muted">없습니다.</p>'}`;
  }
  async function viewAdminReport(id) {
    const r = await X.call('GET', '/api/ctf/admin/reports/' + encodeURIComponent(id));
    const vulnOpts = (r.vulns || []).map((v) => `<option value="${e(v.key)}">${e(v.key)} — ${e(v.title)} ${e(v.cwe)}</option>`).join('');
    X.app.innerHTML = `<p><a href="#/ctf/admin/reports">← 제보 판정</a></p><article class="card"><h1>${e(r.id)} ${e(r.title)}</h1>${reportBody(r)}
      ${r.status === 0 ? '<div class="row"><button class="primary" id="tri">검토 시작</button></div>' : ''}
      ${r.status === 1 ? `<h2>판정</h2><form class="form-grid" id="vf"><div class="split"><label>판정<select id="v-v"><option>유효</option><option>중복</option><option>무효</option></select></label>
        <label>품질 점수 (초안 ${r.quality.draft.total})<input type="number" id="v-q" min="0" max="10" step="0.5" value="${r.quality.draft.total}"></label>
        <label>결함 항목<select id="v-k"><option value="">(연결 안 함)</option>${vulnOpts}</select></label>
        <label>등급 조정<select id="v-g"><option value="">제보 등급 유지 (${e(r.risk.grade)})</option>${['긴급', '높음', '보통', '낮음'].map((g) => `<option>${g}</option>`).join('')}</select></label></div>
        <label>메모 (팀에게 보임)<textarea id="v-n" rows="2"></textarea></label><div class="row"><button class="primary" type="submit">판정 저장</button><span id="m" role="alert"></span></div></form>` : ''}
      ${r.status === 3 ? `<h2>재확인</h2><p class="small muted">팀 인스턴스에 수정이 반영됐는지 확인하고 재현 절차를 다시 실행하세요. 정답 설명서의 재확인 절차를 참고하세요.</p>
        <form class="form-grid" id="kf"><label>메모<textarea id="k-n" rows="2"></textarea></label><div class="row"><button class="primary" type="button" data-pass="1">통과 → 종결</button><button type="button" data-pass="0">실패 → 확인됨으로</button><span id="m" role="alert"></span></div></form>` : ''}
    </article>`;
    const tri = document.getElementById('tri');
    if (tri) tri.addEventListener('click', async () => { await X.call('POST', `/api/ctf/admin/reports/${id}/triage`, {}); viewAdminReport(id); });
    const vf = document.getElementById('vf');
    if (vf) vf.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await X.call('POST', `/api/ctf/admin/reports/${id}/verdict`, { verdict: val('v-v'), quality: Number(val('v-q')), vulnKey: val('v-k') || undefined, grade: val('v-g') || undefined, note: val('v-n') }); viewAdminReport(id); } catch (err) { msg('m', err.message); } });
    document.querySelectorAll('[data-pass]').forEach((b) => b.addEventListener('click', async () => { try { await X.call('POST', `/api/ctf/admin/reports/${id}/recheck`, { pass: b.dataset.pass === '1', note: val('k-n') }); viewAdminReport(id); } catch (err) { msg('m', err.message); } }));
  }

  window.CTF = { route };
})();
