const fs = require('fs'), p = require('path');
const re = new RegExp(process.argv[2] || 'x', 'i');
const roots = process.argv.slice(3);
const out = [];
function w(d) {
  let s; try { s = fs.statSync(d); } catch { return; }
  if (!s.isDirectory()) return scan(d);
  for (const f of fs.readdirSync(d)) {
    if (['node_modules', '.next', '.git', 'dist', 'lib', 'out', 'cache'].includes(f) && d.includes('contracts')) continue;
    if (['node_modules', '.next', '.git'].includes(f)) continue;
    w(p.join(d, f));
  }
}
function scan(q) {
  if (!/\.(ts|tsx|md|example|json|css|sol|mjs|cjs)$|\.env/.test(q)) return;
  fs.readFileSync(q, 'utf8').split('\n').forEach((l, i) => { if (re.test(l)) out.push(q + ':' + (i + 1) + ': ' + l.trim().slice(0, 200)); });
}
roots.forEach(w);
fs.writeFileSync('D:/Downloads/f_out.txt', out.join('\n') || '(none)');
