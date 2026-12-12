const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const PREFIX = 'CS1';

function machineCode() {
  let guid = '';
  if (process.platform === 'win32') {
    try {
      guid = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], {
        encoding: 'utf8',
        windowsHide: true,
      });
    } catch { /* sin registro */ }
  }
  const macs = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (!item.internal && item.mac && item.mac !== '00:00:00:00:00:00') macs.push(item.mac);
    }
  }
  macs.sort();
  const raw = [process.platform, os.arch(), os.cpus()[0]?.model || '', macs[0] || '', guid.replace(/\s+/g, ' ').trim()].join('|');
  const hex = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16).toUpperCase();
  return hex.match(/.{1,4}/g).join('-');
}

function canonical(payload) {
  return JSON.stringify({
    v: 1,
    machine: String(payload.machine || '').trim().toUpperCase(),
    cliente: String(payload.cliente || '').trim(),
    exp: String(payload.exp || ''),
    empresas: Number(payload.empresas),
  });
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function signLicense(payload, privateKeyPem) {
  const body = canonical(payload);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(JSON.parse(body).exp)) throw new Error('La fecha de vencimiento debe ser AAAA-MM-DD.');
  if (!(JSON.parse(body).empresas >= 1)) throw new Error('Indique al menos una empresa.');
  if (!JSON.parse(body).machine) throw new Error('Falta el código del equipo.');
  if (!JSON.parse(body).cliente) throw new Error('Falta el nombre del cliente.');
  const signature = crypto.sign(null, Buffer.from(body), privateKeyPem);
  return `${PREFIX}.${b64url(body)}.${b64url(signature)}`;
}

function verifyLicense(token, publicKeyPem, expectedMachine) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'La clave no tiene el formato de Consultoría Sánchez.' };
  let body;
  let signature;
  try {
    body = Buffer.from(parts[1], 'base64url').toString('utf8');
    signature = Buffer.from(parts[2], 'base64url');
    JSON.parse(body);
  } catch {
    return { ok: false, reason: 'La clave está incompleta o dañada.' };
  }
  const valid = crypto.verify(null, Buffer.from(body), publicKeyPem, signature);
  if (!valid) return { ok: false, reason: 'La clave no es auténtica. Pídale una nueva a Consultoría Sánchez.' };
  const data = JSON.parse(body);
  if (expectedMachine && data.machine !== String(expectedMachine).trim().toUpperCase()) {
    return { ok: false, reason: 'Esta clave pertenece a otro equipo. No se puede copiar.' };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (data.exp < today) return { ok: false, reason: `La clave venció el ${data.exp}.` };
  return { ok: true, tipo: 'clave', machine: data.machine, cliente: data.cliente, exp: data.exp, empresas: Number(data.empresas) };
}

function trialRecord(machine, days = 30, empresas = 3) {
  const start = new Date();
  const expDate = new Date(start.getTime() + days * 86400000);
  return {
    tipo: 'prueba',
    machine: String(machine).trim().toUpperCase(),
    cliente: 'Prueba de 30 días',
    inicio: start.toISOString().slice(0, 10),
    exp: expDate.toISOString().slice(0, 10),
    empresas,
  };
}

function evaluateStored(record, publicKeyPem, expectedMachine) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'No hay una licencia en este equipo.' };
  if (record.tipo === 'prueba') {
    if (record.machine !== String(expectedMachine).trim().toUpperCase()) {
      return { ok: false, reason: 'La prueba pertenece a otro equipo.' };
    }
    const today = new Date().toISOString().slice(0, 10);
    if (!record.exp || record.exp < today) return { ok: false, reason: 'La prueba de 30 días ya venció.' };
    return { ok: true, tipo: 'prueba', machine: record.machine, cliente: record.cliente, exp: record.exp, empresas: Number(record.empresas) || 3 };
  }
  if (record.tipo === 'clave' && record.clave) return verifyLicense(record.clave, publicKeyPem, expectedMachine);
  return { ok: false, reason: 'La licencia guardada no se reconoce.' };
}

function readLicenseFile(file, publicKeyPem, expectedMachine) {
  if (!file || !fs.existsSync(file)) return { ok: false, reason: 'Este equipo todavía no está activado.' };
  try {
    return evaluateStored(JSON.parse(fs.readFileSync(file, 'utf8')), publicKeyPem, expectedMachine);
  } catch {
    return { ok: false, reason: 'El archivo de licencia está dañado.' };
  }
}

module.exports = {
  machineCode, canonical, signLicense, verifyLicense, trialRecord, evaluateStored, readLicenseFile,
};
