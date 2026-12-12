const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { signLicense, verifyLicense, trialRecord, evaluateStored, machineCode } = require('../src/license');

const pair = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const equipo = 'ABCD-EFGH-IJKL-MNOP';

function clave(extra = {}) {
  return signLicense({ machine: equipo, cliente: 'Cliente Demo', exp: '2099-01-01', empresas: 4, ...extra }, pair.privateKey);
}

test('una clave válida abre y una alterada o de otro equipo no', () => {
  const token = clave();
  const ok = verifyLicense(token, pair.publicKey, equipo);
  assert.equal(ok.ok, true);
  assert.equal(ok.empresas, 4);
  assert.equal(verifyLicense(token + 'x', pair.publicKey, equipo).ok, false);
  assert.match(verifyLicense(token, pair.publicKey, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ').reason, /otro equipo/);
  assert.equal(verifyLicense(clave({ exp: '2000-01-01' }), pair.publicKey, equipo).ok, false);
});

test('la prueba local no viaja a otro equipo y vence', () => {
  const trial = trialRecord(equipo, 30, 3);
  assert.equal(evaluateStored(trial, pair.publicKey, equipo).ok, true);
  assert.equal(evaluateStored(trial, pair.publicKey, 'OTRO-EQUI-POXX-XXXX').ok, false);
  trial.exp = '2000-01-01';
  assert.match(evaluateStored(trial, pair.publicKey, equipo).reason, /venció/);
  const signed = { tipo: 'clave', clave: clave() };
  assert.equal(evaluateStored(signed, pair.publicKey, equipo).ok, true);
  assert.equal(evaluateStored({ tipo: 'clave', clave: clave() }, pair.publicKey, 'OTRO-EQUI-POXX-XXXX').ok, false);
});

test('el código de equipo es estable en esta ejecución', () => {
  assert.equal(machineCode(), machineCode());
  assert.match(machineCode(), /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
});

test('el cupo de empresas rechaza cuando la licencia está llena', async () => {
  process.env.NODE_ENV = 'test';
  process.env.CONTABLE_DESKTOP = '1';
  delete process.env.DATABASE_URL;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-lic-'));
  const file = path.join(dir, 'licencia.json');
  const { machineCode: code } = require('../src/license');
  fs.writeFileSync(file, JSON.stringify({ tipo: 'clave', clave: signLicense({
    machine: code(), cliente: 'Prueba cupo', exp: '2099-12-31', empresas: 2,
  }, pair.privateKey) }));
  process.env.CONTABLE_LICENSE_PATH = file;
  process.env.CONTABLE_LICENSE_PUBLIC = path.join(dir, 'pub.pem');
  fs.writeFileSync(process.env.CONTABLE_LICENSE_PUBLIC, pair.publicKey);
  const { initDb } = require('../src/db');
  const { ensureSchema } = require('../src/schema');
  const { assertCupoEmpresas } = require('../src/cupo');
  const db = await initDb();
  await ensureSchema();
  await db.run("INSERT INTO companies (name, ruc, obligado, regimen, agente_retencion, is_demo, establecimiento, punto_emision, ambiente_sri, created_at) VALUES ('A','1790000000001',1,'GENERAL',0,1,'001','001','1','2026-01-01')");
  await db.run("INSERT INTO companies (name, ruc, obligado, regimen, agente_retencion, is_demo, establecimiento, punto_emision, ambiente_sri, created_at) VALUES ('B','1790000000001',1,'GENERAL',0,1,'001','001','1','2026-01-01')");
  await assert.rejects(() => assertCupoEmpresas(), /permite 2 empresas/);
});
