const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { machineCode, verifyLicense, trialRecord, readLicenseFile } = (() => {
  try { return require('./license.min.js'); }
  catch { return require('../src/license'); }
})();
const { main: startServer } = require('../server');

const PUBLIC_KEY = fs.readFileSync(path.join(__dirname, 'license-public.pem'), 'utf8');
const DATA_DIR_NAME = 'SistemaContableConsultoriaSanchez';

let win;
let serverHandle;
let userDir;

function licenseFile() {
  return path.join(userDir, 'licencia.json');
}

function dbFile() {
  return path.join(userDir, 'contable.db');
}

function currentStatus() {
  return readLicenseFile(licenseFile(), PUBLIC_KEY, machineCode());
}

function saveLicense(record) {
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(licenseFile(), JSON.stringify(record, null, 2));
}

async function openApp() {
  process.env.CONTABLE_DESKTOP = '1';
  process.env.CONTABLE_LICENSE_PATH = licenseFile();
  process.env.CONTABLE_LICENSE_PUBLIC = path.join(__dirname, 'license-public.pem');
  process.env.SQLITE_PATH = dbFile();
  if (!process.env.SESSION_SECRET) {
    const secretFile = path.join(userDir, 'session.secret');
    if (fs.existsSync(secretFile)) process.env.SESSION_SECRET = fs.readFileSync(secretFile, 'utf8');
    else {
      process.env.SESSION_SECRET = require('crypto').randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, process.env.SESSION_SECRET);
    }
  }
  serverHandle = await startServer({ desktop: true, sqlitePath: dbFile(), port: 0 });
  await win.loadURL(`http://127.0.0.1:${serverHandle.port}/`);
  buildMenu();
}

function buildMenu() {
  const go = (hash) => {
    if (!serverHandle) return;
    win.loadURL(`http://127.0.0.1:${serverHandle.port}/${hash}`);
  };
  const template = [
    { label: 'Archivo', submenu: [
      { label: 'Exportar base de datos…', click: exportDb },
      { label: 'Importar base de datos…', click: importDb },
      { type: 'separator' },
      { label: 'Salir', role: 'quit' },
    ] },
    { label: 'Empresas', submenu: [
      { label: 'Lista de empresas', click: () => go('#/empresas') },
      { label: 'Ficha de la empresa', click: () => go('#/empresa') },
    ] },
    { label: 'Contabilidad', submenu: [
      { label: 'Plan de cuentas', click: () => go('#/cuentas') },
      { label: 'Diario general', click: () => go('#/diario') },
      { label: 'Asiento manual', click: () => go('#/asiento') },
      { label: 'Balance de comprobación', click: () => go('#/comprobacion') },
      { label: 'Situación financiera', click: () => go('#/balance') },
      { label: 'Estado de resultados', click: () => go('#/resultados') },
    ] },
    { label: 'SRI', submenu: [
      { label: 'Formulario 104', click: () => go('#/sri104') },
      { label: 'Formulario 103', click: () => go('#/sri103') },
      { label: 'Anexo ATS', click: () => go('#/ats') },
    ] },
    { label: 'RRHH', submenu: [
      { label: 'Rol de pagos', click: () => go('#/nomina') },
    ] },
    { label: 'Cuentas por cobrar', submenu: [
      { label: 'Cobros', click: () => go('#/cobro/COBRO/AR') },
      { label: 'Cartera', click: () => go('#/cartera/AR') },
      { label: 'Estado de cuenta', click: () => go('#/estado/AR') },
    ] },
    { label: 'Cuentas por pagar', submenu: [
      { label: 'Pagos', click: () => go('#/cobro/PAGO/AP') },
      { label: 'Cartera', click: () => go('#/cartera/AP') },
      { label: 'Estado de cuenta', click: () => go('#/estado/AP') },
    ] },
    { label: 'Reportes', submenu: [
      { label: 'Mayorización', click: () => go('#/mayor') },
      { label: 'Cruces de saldos', click: () => go('#/cruces') },
      { label: 'Situación financiera', click: () => go('#/balance') },
    ] },
    { label: 'Ayuda', submenu: [
      { label: 'Código de este equipo', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Código del equipo', message: machineCode(), detail: 'Envíe este código a Consultoría Sánchez para recibir su clave.' }) },
      { label: 'Acerca de', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Acerca de', message: 'Sistema Contable – Consultoría Sánchez', detail: 'Programa de escritorio para llevar la contabilidad de varias empresas en esta computadora. Los datos quedan en su carpeta AppData. La versión en internet se publicará más adelante.' }) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function exportDb() {
  const picked = await dialog.showSaveDialog(win, {
    title: 'Exportar base de datos',
    defaultPath: 'contable-respaldo.db',
    filters: [{ name: 'Base SQLite', extensions: ['db'] }],
  });
  if (picked.canceled || !picked.filePath) return;
  const db = serverHandle.db;
  if (db.checkpoint) db.checkpoint();
  fs.copyFileSync(db.file, picked.filePath);
  dialog.showMessageBox(win, { type: 'info', message: 'Copia guardada.', detail: picked.filePath });
}

async function importDb() {
  const picked = await dialog.showOpenDialog(win, {
    title: 'Importar base de datos',
    filters: [{ name: 'Base SQLite', extensions: ['db'] }],
    properties: ['openFile'],
  });
  if (picked.canceled || !picked.filePaths[0]) return;
  const confirm = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Cancelar', 'Reemplazar'], defaultId: 0, cancelId: 0,
    message: 'Esto reemplaza la contabilidad de este equipo por el archivo elegido.',
  });
  if (confirm.response !== 1) return;
  const src = picked.filePaths[0];
  const dest = dbFile();
  const port = serverHandle.port;
  await new Promise((resolve, reject) => serverHandle.server.close((err) => (err ? reject(err) : resolve())));
  serverHandle.db.close();
  fs.copyFileSync(src, dest);
  fs.rmSync(dest + '-wal', { force: true });
  fs.rmSync(dest + '-shm', { force: true });
  serverHandle = await startServer({ desktop: true, sqlitePath: dest, port });
  win.loadURL(`http://127.0.0.1:${serverHandle.port}/`);
}

function createWindow() {
  const iconPng = path.join(__dirname, '..', 'build', 'icon.png');
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'Sistema Contable – Consultoría Sánchez',
    icon: fs.existsSync(iconPng) ? iconPng : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.removeMenu();
}

process.on('uncaughtException', (err) => {
  console.error('FALLO', err);
});

app.whenReady().then(async () => {
  console.log('ESCRITORIO_LISTO');
  app.setPath('userData', path.join(app.getPath('appData'), DATA_DIR_NAME));
  userDir = app.getPath('userData');
  fs.mkdirSync(userDir, { recursive: true });
  createWindow();
  ipcMain.handle('licencia:codigo', () => machineCode());
  ipcMain.handle('licencia:activar', (_e, clave) => {
    const status = verifyLicense(clave, PUBLIC_KEY, machineCode());
    if (!status.ok) return status;
    saveLicense({ tipo: 'clave', clave: String(clave).trim(), ...status });
    openApp().catch((err) => dialog.showErrorBox('No se pudo abrir', err.message));
    return status;
  });
  ipcMain.handle('licencia:prueba', () => {
    const record = trialRecord(machineCode(), 30, 3);
    saveLicense(record);
    openApp().catch((err) => dialog.showErrorBox('No se pudo abrir', err.message));
    return { ok: true, exp: record.exp };
  });
  const status = currentStatus();
  if (status.ok) {
    await openApp();
  } else {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Ayuda', submenu: [{ label: 'Salir', role: 'quit' }] }]));
    await win.loadFile(path.join(__dirname, 'license.html'));
  }
});

app.on('window-all-closed', () => app.quit());
