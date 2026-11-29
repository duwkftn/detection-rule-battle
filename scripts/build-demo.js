// GitHub Pages용 데모(index.html): 13장 종합 점검 + 14장 CTF + 15장 룰 배틀 화면과 로직을 한 파일로 묶는다.
// 실제 운영(server.js)에서 문항 정답·비공개 정답 설명서·플래그 비밀값·로그 라벨은 서버만 읽는다.
'use strict';
const fs = require('fs');
const path = require('path');
const { loadBank } = require('../lib/assessment/bank');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const bank = loadBank(ROOT);
if (bank.errors.length) { console.error(bank.errors.join('\n')); process.exit(1); }
const challenges = fs.readdirSync(path.join(ROOT, 'challenges')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(read('challenges/' + f)));
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');

const data = { units: bank.units, book: bank.book, challenges, evidenceSample: fs.readFileSync(path.join(ROOT, 'demo', 'evidence-sample.png')).toString('base64'), ch7: {} };
for (const f of ['fw.log', 'auth.log', 'ids.log', 'access.log', 'waf.log']) data.ch7[f] = read('corpus/ch7/' + f);

let html = read('public/index.html');
html = html.replace('<link rel="stylesheet" href="style.css">', () => `<meta name="description" content="13·14장 서버에 붙인 탐지 룰 배틀: 6·7장 로그 재생, 조건·임계치 룰, 정탐·오탐·미탐 실시간 점수판, 학기 대시보드">\n<style>\n${read('public/style.css')}</style>`);
const scripts = [
  `window.DEMO = true;\nwindow.DEMO_BANK = ${JSON.stringify(data)};`,
  read('lib/sha256.js'), read('lib/assessment/grader.js'), read('lib/assessment/core.js'), read('lib/assessment/api.js'), read('lib/assessment/seed.js'),
  read('lib/ctf/core.js'), read('lib/ctf/api.js'), read('lib/ctf/seed.js'),
  read('lib/battle/rules.js'), read('lib/battle/corpus.js'), read('lib/battle/core.js'), read('lib/battle/api.js'), read('lib/battle/samples.js'), read('lib/battle/seed.js'),
  read('demo/shim.js'), read('public/ctf.js'), read('public/battle.js'), read('public/app.js')
];
const tags = /<script src="rules\.js"><\/script>\s*<script src="ctf\.js"><\/script>\s*<script src="battle\.js"><\/script>\s*<script src="app\.js"><\/script>/;
if (!tags.test(html)) throw new Error('index.html의 script 태그를 찾지 못했습니다');
html = html.replace(tags, () => scripts.map((s) => `<script>\n${safe(s)}\n</script>`).join('\n'));
html = html.replace(/<title>([^<]*)<\/title>/, '<title>$1 (데모)</title>');
fs.writeFileSync(path.join(ROOT, 'index.html'), html);
console.log(`index.html 생성: ${(html.length / 1024).toFixed(0)} KB`);
