// items/*.json 과 book.json 을 읽어 검사한다 (서버 전용)
const fs = require('fs');
const path = require('path');
const G = require('./grader');

function loadBank(root) {
  const dir = path.join(root, 'items');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const units = [];
  const errors = [];
  for (const f of files) {
    let u;
    try { u = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { errors.push(`${f}: JSON 오류 ${e.message}`); continue; }
    errors.push(...G.validateUnit(u, f));
    units.push(u);
  }
  const ids = units.map((u) => u.id);
  ids.forEach((id, i) => { if (ids.indexOf(id) !== i) errors.push(`능력단위 id 중복: ${id}`); });
  let book = { title: '', chapters: {} };
  const bp = path.join(root, 'book.json');
  if (fs.existsSync(bp)) book = JSON.parse(fs.readFileSync(bp, 'utf8'));
  for (const u of units) for (const it of u.items || []) {
    if (it.refs && !book.chapters[String(it.refs.chapter)]) errors.push(`${u.id}/${it.id}: book.json에 ${it.refs.chapter}장이 없음`);
  }
  return { units, book, errors };
}

module.exports = { loadBank };
