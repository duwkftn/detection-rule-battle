// 종합 점검 서버 + CTF + 탐지 룰 배틀 (15장) — 13·14장 서버에 /api/battle 을 붙였다. 의존성 없이 node 내장 모듈만 사용
// 실행: node server.js   (환경 변수: PORT, HOST, PROF_PASSWORD, DATA_DIR, SPEC_PATH)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadBank } = require('./lib/assessment/bank');
const { createCore, emptyDb } = require('./lib/assessment/core');
const { createApi } = require('./lib/assessment/api');
const { createCtf } = require('./lib/ctf/core');
const { createCtfApi } = require('./lib/ctf/api');
const Corpus = require('./lib/battle/corpus');
const { createBattle } = require('./lib/battle/core');
const { createBattleApi } = require('./lib/battle/api');

const ROOT = __dirname;
const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/ctf.js': ['public/ctf.js', 'text/javascript; charset=utf-8'],
  '/battle.js': ['public/battle.js', 'text/javascript; charset=utf-8'],
  '/rules.js': ['lib/battle/rules.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8']
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
};
const SESSION_TTL = 8 * 3600 * 1000;
const BODY_LIMIT = 64 * 1024;
const EVIDENCE_LIMIT = 1536 * 1024; // 증거 이미지 업로드(base64) 경로만 [임의]

function createServer(opts) {
  opts = opts || {};
  const dataDir = opts.dataDir || process.env.DATA_DIR || path.join(ROOT, 'data');
  const specPath = opts.specPath || process.env.SPEC_PATH || path.join(ROOT, 'SPEC.md');
  const log = opts.log || console.log;
  fs.mkdirSync(dataDir, { recursive: true });

  const bank = loadBank(ROOT);
  if (bank.errors.length) throw new Error('문항 파일 오류:\n' + bank.errors.join('\n'));
  const core = createCore(bank);

  const dbPath = path.join(dataDir, 'db.json');
  const db = fs.existsSync(dbPath) ? JSON.parse(fs.readFileSync(dbPath, 'utf8')) : emptyDb();
  const challenges = fs.readdirSync(path.join(ROOT, 'challenges')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'challenges', f), 'utf8')));
  const ctf = createCtf({ book: bank.book, challenges, random: () => crypto.randomInt(0, 1 << 30) / (1 << 30) });
  ctf.ensure(db);
  // 15장: 6·7장 로그 샘플로 재생 묶음을 만든다
  const ch7 = {};
  for (const f of ['fw.log', 'auth.log', 'ids.log', 'access.log', 'waf.log']) ch7[f] = fs.readFileSync(path.join(ROOT, 'corpus', 'ch7', f), 'utf8');
  const battle = createBattle({ corpus: Corpus.build(ch7) });
  battle.ensure(db);
  const evDir = path.join(dataDir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const persist = () => { const tmp = dbPath + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, dbPath); };

  // 수강생 명단(선택): data/roster.txt 한 줄에 학번 하나("학번,이름"도 가능). 없으면 형식만 검사.
  const rosterPath = path.join(dataDir, 'roster.txt');
  const roster = fs.existsSync(rosterPath)
    ? new Set(fs.readFileSync(rosterPath, 'utf8').split(/\r?\n/).map((l) => l.split(',')[0].trim()).filter(Boolean))
    : null;

  let password = opts.password || process.env.PROF_PASSWORD;
  if (!password) { password = crypto.randomBytes(9).toString('base64url'); log(`[안내] PROF_PASSWORD가 없어 임시 교수 비밀번호를 만들었습니다: ${password}`); }
  const pwHash = crypto.createHash('sha256').update(password).digest();
  const checkPassword = (pw) => crypto.timingSafeEqual(crypto.createHash('sha256').update(pw).digest(), pwHash);

  const api = createApi(core, {
    isEnrolled: (sid) => !roster || roster.has(sid),
    checkPassword,
    canWriteSpec: true,
    writeSpec: (md) => {
      const old = fs.existsSync(specPath) ? fs.readFileSync(specPath, 'utf8') : '# SPEC\n';
      fs.writeFileSync(specPath, core.applySpec(old, md));
      return { written: true, path: path.basename(specPath) };
    },
    persist
  });
  const battleApi = createBattleApi(battle, { persist }, { assessment: core, ctf });
  const ctfApi = createCtfApi(ctf, {
    persist,
    saveEvidence: (id, b64) => fs.writeFileSync(path.join(evDir, id + '.bin'), Buffer.from(b64, 'base64')),
    readEvidence: (id) => { const f = path.join(evDir, id.replace(/[^\w]/g, '') + '.bin'); return fs.existsSync(f) ? { base64: fs.readFileSync(f).toString('base64') } : null; }
  });

  const sessions = new Map();
  const attempts = new Map(); // 로그인 시도 제한: IP당 5분에 10회 [임의]
  const cookieOf = (req) => { const m = /(?:^|;\s*)sid=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || ''); return m ? m[1] : null; };

  function send(res, status, body, type, extra) {
    res.writeHead(status, Object.assign({ 'Content-Type': type }, SECURITY_HEADERS, extra || {}));
    res.end(body);
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      // 한도를 넘으면 나머지는 버리고 끝까지 읽은 뒤 413을 보낸다(클라이언트가 응답을 받도록). 4배를 넘으면 연결을 끊는다.
      req.on('data', (c) => { size += c.length; if (size > limit * 4) req.destroy(); else if (size <= limit) chunks.push(c); });
      req.on('end', () => (size > limit ? reject(Object.assign(new Error('요청이 너무 큽니다'), { status: 413 })) : resolve(Buffer.concat(chunks).toString('utf8'))));
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const p = url.pathname;
      if (!p.startsWith('/api/')) {
        const f = req.method === 'GET' && STATIC[p];
        if (!f) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
        return send(res, 200, fs.readFileSync(path.join(ROOT, f[0])), f[1]);
      }

      let body = null;
      if (req.method === 'POST' || req.method === 'PUT') {
        // CSRF 방어: JSON 본문만 받고, Origin이 있으면 Host와 같아야 한다 (쿠키는 SameSite=Strict)
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 415, JSON.stringify({ error: 'JSON만 받습니다' }), 'application/json');
        const origin = req.headers.origin;
        let originHost = null;
        try { originHost = origin ? new URL(origin).host : null; } catch { originHost = '?'; }
        if (origin && originHost !== req.headers.host) return send(res, 403, JSON.stringify({ error: '출처가 다릅니다' }), 'application/json');
        const raw = await readBody(req, p.endsWith('/evidence') ? EVIDENCE_LIMIT : BODY_LIMIT);
        try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, JSON.stringify({ error: 'JSON 형식 오류' }), 'application/json'); }
      }

      const token = cookieOf(req);
      let session = token && sessions.get(token);
      if (session && session.exp < Date.now()) { sessions.delete(token); session = null; }
      const setCookie = [];
      const ip = req.socket.remoteAddress;
      if (/login$/.test(p) && req.method === 'POST') {
        const a = (attempts.get(ip) || []).filter((t) => t > Date.now() - 300000);
        if (a.length >= 10) return send(res, 429, JSON.stringify({ error: '로그인 시도가 너무 많습니다. 5분 뒤 다시 시도하세요' }), 'application/json');
        a.push(Date.now()); attempts.set(ip, a);
      }
      const ctx = {
        db, session: session || null, body, query: Object.fromEntries(url.searchParams),
        login(s) {
          if (token) sessions.delete(token);
          const t = crypto.randomBytes(24).toString('base64url');
          sessions.set(t, Object.assign({ exp: Date.now() + SESSION_TTL }, s));
          setCookie.push(`sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}`);
        },
        logout() { if (token) sessions.delete(token); setCookie.push('sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); }
      };
      const r = p.startsWith('/api/battle/') ? (battleApi.handle(ctx, req.method, p) || { status: 404, json: { error: '없는 경로입니다' } }) : p.startsWith('/api/ctf/') ? (ctfApi.handle(ctx, req.method, p) || { status: 404, json: { error: '없는 경로입니다' } }) : api.handle(ctx, req.method, p);
      const extra = setCookie.length ? { 'Set-Cookie': setCookie } : {};
      if (r.binary != null) {
        // 올린 이미지는 문서로 해석되지 않게: 형식 고정 + 샌드박스
        return send(res, r.status, Buffer.from(r.binary, 'base64'), r.type, Object.assign(extra, { 'Content-Security-Policy': "sandbox; default-src 'none'", 'Content-Disposition': 'inline' }));
      }
      if (r.text != null) {
        if (r.filename) extra['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(r.filename)}`;
        return send(res, r.status, r.text, r.type, extra);
      }
      return send(res, r.status, JSON.stringify(r.json), 'application/json; charset=utf-8', extra);
    } catch (e) {
      if (e.status) return send(res, e.status, JSON.stringify({ error: e.message }), 'application/json');
      log('[오류]', e);
      return send(res, 500, JSON.stringify({ error: '서버 오류' }), 'application/json');
    }
  });

  return { server, db, core, ctf, battle, password };
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const { server, core } = createServer();
  server.listen(port, host, () => {
    console.log(`종합 점검 서버 + CTF + 룰 배틀: http://${host}:${port}/  (능력단위 ${core.bank.units.length}개, 항목 ${core.bank.units.reduce((a, u) => a + u.items.length, 0)}개)`);
    console.log('교수 화면: 같은 주소에서 [교수 로그인]');
  });
}
