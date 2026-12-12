const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const destRoot = path.join(root, '.pack-modules');

fs.rmSync(destRoot, { recursive: true, force: true });

const listed = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
}).split('\n').map((line) => line.trim()).filter(Boolean);

let copied = 0;
for (const src of listed) {
  if (src === root) continue;
  const rel = path.relative(root, src);
  if (rel.startsWith('..') || !rel.split(path.sep).includes('node_modules')) {
    throw new Error('Ruta de dependencia inesperada: ' + src);
  }
  const dest = path.join(destRoot, rel);
  fs.cpSync(src, dest, {
    recursive: true,
    dereference: true,
    filter: (item) => {
      const inside = path.relative(src, item);
      return inside !== 'node_modules' && !inside.startsWith('node_modules' + path.sep);
    },
  });
  copied += 1;
}

if (copied < 10) throw new Error('El árbol de producción quedó vacío.');
const helpers = path.join(destRoot, 'node_modules', 'call-bind-apply-helpers', 'package.json');
if (!fs.existsSync(helpers)) throw new Error('Falta call-bind-apply-helpers en el árbol de producción.');
console.log('Módulos de producción preparados:', copied);
