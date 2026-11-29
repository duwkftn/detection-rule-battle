// 헤드리스 Edge로 데모(index.html)와 서버 화면을 열어 렌더링을 확인하고 스크린샷을 남긴다.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
execFileSync(process.execPath, [path.join(__dirname, 'build-demo.js')], { stdio: 'inherit' });
const page = pathToFileURL(path.join(ROOT, 'index.html')).href;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-'));
const base = ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', `--user-data-dir=${profile}`, '--virtual-time-budget=6000'];

function dom(url) { return execFileSync(EDGE, [...base, '--dump-dom', url], { encoding: 'utf8', maxBuffer: 32 << 20 }); }
function shot(url, file, w, h) { execFileSync(EDGE, [...base, `--window-size=${w},${h}`, `--screenshot=${path.join(ROOT, 'docs', file)}`, url], { stdio: 'ignore' }); }

const P = '20250131'; // 가상 룰 배틀 참가자 (v1 시끄러움 → v3 개선)
const checks = [
  ['?fresh=1#/login', ['학번 로그인', '룰 배틀']],
  [`?as=${P}#/battle`, ['탐지 룰 배틀', '룰 묶음', '실시간 로그', '제출 기록', '재생 중']],
  [`?as=${P}#/battle/board`, ['룰 배틀 점수판', '정탐', '오탐', '미탐']],
  [`?as=${P}#/battle/guide`, ['룰 문법', 'contains_any', 'sum']],
  ['?as=prof#/battle', ['룰 배틀 운영', '새로 시작', '참가자 제출']],
  ['?as=prof#/battle/dashboard', ['학기 대시보드', '참가자별 오탐 상위 룰', '문제별 정답률', '항목별 정답률']],
  ['?as=prof#/battle/answers', ['정답표', 'C7-SQLI', '6장']],
  [`?as=20250103#/ctf`, ['종합 점검 서버 v1']],
  ['?as=prof#/prof', ['서술형 채점 대기']]
];
let fail = 0;
for (const [q, want] of checks) {
  const html = dom(page + q);
  const miss = want.filter((w) => w && !html.includes(w));
  console.log(`${miss.length ? '✘' : '✔'} ${q}${miss.length ? '  누락: ' + miss.join(', ') : ''}`);
  if (miss.length) fail++;
}
// 참가자 룰 배틀 화면에 정답 라벨(출처·시나리오 결정표)이 보이면 안 된다
const pv = (dom(page + `?as=${P}#/battle`).split('<main')[1] || '').split('</main>')[0];
if (/6장 시나리오|C7-|C6-|결정표 R/.test(pv)) { console.log('✘ 참가자 화면에 정답 라벨'); fail++; } else console.log('✔ 참가자 화면에 정답 라벨 없음');

// 서버 모드: 별도 프로세스로 띄우고 CSP 아래에서 화면이 뜨는지 확인
const { spawn } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncs-smoke-'));
const port = 3900 + Math.floor(Math.random() * 90);
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: tmp, PROF_PASSWORD: 'x' }) });
srv.stdout.on('data', (d) => {
  if (!String(d).includes('종합 점검 서버')) return;
  try {
    const html = dom(`http://127.0.0.1:${port}/`);
    const ok = html.includes('학번 로그인') && !html.includes('데모 모드');
    console.log(`${ok ? '✔' : '✘'} 서버 모드 로그인 화면 (CSP 적용)`);
    if (!ok) fail++;
  } finally { srv.kill(); }
  if (process.argv.includes('--shots')) {
    shot(page + `?fresh=1&as=${P}#/battle`, 'screenshot.png', 1280, 1250);
    shot(page + `?as=${P}#/battle/board`, 'board.png', 1100, 800);
    shot(page + '?as=prof#/battle/dashboard', 'dashboard.png', 1280, 1700);
    shot(page + '?as=prof#/battle', 'control.png', 1100, 900);
    console.log('스크린샷: docs/screenshot.png, board.png, dashboard.png, control.png');
  }
  setTimeout(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* 잠긴 파일 무시 */ }
    process.exit(fail ? 1 : 0);
  }, 500);
});
