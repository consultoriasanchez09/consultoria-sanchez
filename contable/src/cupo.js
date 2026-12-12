const path = require('path');
function loadLicense() {
  try { return require('./license'); }
  catch { return require(path.join(__dirname, '..', 'desktop', 'license.min.js')); }
}
const { readLicenseFile, machineCode } = loadLicense();
const { getDb } = require('./db');
const { AppError } = require('./errors');
const fs = require('fs');

function publicKey() {
  const bundled = path.join(__dirname, '..', 'desktop', 'license-public.pem');
  if (process.env.CONTABLE_LICENSE_PUBLIC && fs.existsSync(process.env.CONTABLE_LICENSE_PUBLIC)) {
    return fs.readFileSync(process.env.CONTABLE_LICENSE_PUBLIC, 'utf8');
  }
  if (fs.existsSync(bundled)) return fs.readFileSync(bundled, 'utf8');
  return '';
}

async function assertCupoEmpresas() {
  const file = process.env.CONTABLE_LICENSE_PATH;
  if (!file) return;
  const status = readLicenseFile(file, publicKey(), machineCode());
  if (!status.ok) throw new AppError(status.reason);
  const row = await getDb().get('SELECT COUNT(*) AS n FROM companies');
  if (Number(row.n) >= status.empresas) {
    throw new AppError(`Su ${status.tipo === 'prueba' ? 'prueba' : 'licencia'} permite ${status.empresas} empresas. Para ampliarla escriba a Consultoría Sánchez.`);
  }
}

module.exports = { assertCupoEmpresas };
