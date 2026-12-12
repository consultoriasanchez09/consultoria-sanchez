process.env.NODE_ENV = 'test';
process.env.CONTABLE_DESKTOP = '1';
delete process.env.DATABASE_URL;

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { signLicense, machineCode } = require('../src/license');
const { makeRucPrivada } = require('../src/ecuador');

const pair = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

test('el escritorio crea una empresa, registra un asiento que cuadra y lo muestra en el mayor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-desk-'));
  const pub = path.join(dir, 'pub.pem');
  fs.writeFileSync(pub, pair.publicKey);
  const equipo = machineCode();
  fs.writeFileSync(path.join(dir, 'licencia.json'), JSON.stringify({
    tipo: 'clave',
    clave: signLicense({ machine: equipo, cliente: 'Prueba de escritorio', exp: '2099-06-01', empresas: 3 }, pair.privateKey),
  }));
  process.env.CONTABLE_LICENSE_PATH = path.join(dir, 'licencia.json');
  process.env.CONTABLE_LICENSE_PUBLIC = pub;
  const { main } = require('../server');
  const started = await main({ desktop: true, port: 0 });
  const base = `http://127.0.0.1:${started.port}`;
  const jar = new Map();
  async function call(url, opts = {}) {
    const res = await fetch(base + url, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    for (const line of setCookie) {
      const [pairCookie] = line.split(';');
      const [k, v] = pairCookie.split('=');
      jar.set(k, v);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }
  await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'Consultora2026!' } });
  const created = await call('/api/companies', {
    method: 'POST',
    body: { name: 'Taller San José', ruc: makeRucPrivada('17', '880011'), obligado: true, regimen: 'GENERAL', city: 'Quito' },
  });
  assert.equal(created.is_demo, 0);
  await call('/api/session/company', { method: 'POST', body: { companyId: created.id } });
  const entry = await call('/api/journal', {
    method: 'POST',
    body: {
      date: '2026-11-02',
      description: 'Aporte del propietario',
      lines: [
        { code: '1.1.1.01.01', debit: '100.00', credit: '' },
        { code: '3.1.1.01.01', debit: '', credit: '100.00' },
      ],
    },
  });
  assert.ok(entry.number);
  const accounts = await call('/api/accounts');
  const caja = accounts.items.find((a) => a.code === '1.1.1.01.01');
  const mayor = await call(`/api/reports/ledger?accountId=${caja.id}&from=2026-11-01&to=2026-11-30`);
  assert.equal(mayor.endingCents, 10000);
  const sheet = await call('/api/reports/balance-sheet?date=2026-11-30');
  assert.equal(sheet.balanced, true);
  fs.writeFileSync(path.join(dir, 'licencia.json'), JSON.stringify({
    tipo: 'clave',
    clave: signLicense({ machine: 'FFFF-FFFF-FFFF-FFFF', cliente: 'Copia', exp: '2099-06-01', empresas: 9 }, pair.privateKey),
  }));
  await assert.rejects(() => call('/api/companies', {
    method: 'POST',
    body: { name: 'Otra', ruc: makeRucPrivada('09', '880022'), obligado: true },
  }), /otro equipo/);
  started.server.close();
});
