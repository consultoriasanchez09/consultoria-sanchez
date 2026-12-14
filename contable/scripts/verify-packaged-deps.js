const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const asar = require('@electron/asar');

const root = path.join(__dirname, '..');
const asarPath = path.resolve(process.argv[2] || path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar'));
if (!fs.existsSync(asarPath)) {
  console.error('No está el paquete:', asarPath);
  process.exit(1);
}

const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contable-asar-'));
asar.extractAll(asarPath, extractDir);

const listed = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
}).split('\n').map((line) => line.trim()).filter((line) => line && line !== root);

const missing = [];
for (const src of listed) {
  const rel = path.relative(root, src);
  if (!fs.existsSync(path.join(extractDir, rel, 'package.json'))) missing.push(rel);
}
if (missing.length) {
  console.error('Faltan ' + missing.length + ' módulos de producción:\n' + missing.join('\n'));
  process.exit(1);
}

function findPackage(name, fromDir) {
  let dir = fromDir;
  while (true) {
    const candidate = path.join(dir, 'node_modules', name, 'package.json');
    if (fs.existsSync(candidate)) return path.dirname(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const unresolved = [];
const seen = new Set();
function walkPackage(dir) {
  const metaPath = path.join(dir, 'package.json');
  if (!fs.existsSync(metaPath) || seen.has(dir)) return;
  seen.add(dir);
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  for (const name of Object.keys(meta.dependencies || {})) {
    const resolved = findPackage(name, dir);
    if (!resolved) {
      unresolved.push(name + '  ←  ' + (path.relative(extractDir, dir) || '.'));
      continue;
    }
    walkPackage(resolved);
  }
}
walkPackage(extractDir);
if (unresolved.length) {
  console.error('No se puede resolver:\n' + unresolved.join('\n'));
  process.exit(1);
}

const child = `
const path = require('path');
const root = ${JSON.stringify(extractDir)};
require(path.join(root, 'server.js'));
for (const name of ['express', 'express-session', 'bcryptjs', 'pdfkit', 'exceljs', 'pg', 'qs', 'call-bind-apply-helpers']) {
  require(require.resolve(name, { paths: [root] }));
}
const Module = require('module');
const electron = {
  app: { whenReady() { return { then() {} }; }, on() {}, setPath() {}, getPath() { return ${JSON.stringify(os.tmpdir())}; }, quit() {} },
  BrowserWindow: function BrowserWindow() {},
  Menu: { setApplicationMenu() {}, buildFromTemplate() { return {}; } },
  dialog: {},
  ipcMain: { handle() {} },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electron;
  return load.apply(this, arguments);
};
require(path.join(root, 'desktop', 'main.js'));
console.log('REQUIRE_OK');
`;
execFileSync(process.execPath, ['-e', child], {
  cwd: extractDir,
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test' },
});
console.log('Árbol de producción completo:', listed.length, 'paquetes');
