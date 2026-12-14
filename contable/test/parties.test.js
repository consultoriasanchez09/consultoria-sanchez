process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.CONTABLE_LICENSE_PATH;
delete process.env.CONTABLE_LICENSE_PUBLIC;
delete process.env.CONTABLE_DESKTOP;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeRucPrivada, makeCedula } = require('../src/ecuador');

test('crear y editar proveedores y clientes queda en SQLite y en el listado de esa empresa', async () => {
  delete process.env.CONTABLE_LICENSE_PATH;
  delete process.env.CONTABLE_LICENSE_PUBLIC;
  delete process.env.CONTABLE_DESKTOP;
  const { main } = require('../server');
  const { getDb } = require('../src/db');
  const started = await main({ desktop: true, port: 0 });
  try {
  const base = `http://127.0.0.1:${started.port}`;
  const jar = new Map();
  async function call(url, opts = {}) {
    const res = await fetch(base + url, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    for (const line of res.headers.getSetCookie?.() || []) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || res.statusText);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'Consultora2026!' } });
  const company = await call('/api/companies', {
    method: 'POST',
    body: { name: 'Proveedores del Sur', ruc: makeRucPrivada('17', '441100'), obligado: true, regimen: 'GENERAL', city: 'Quito' },
  });
  await call('/api/session/company', { method: 'POST', body: { companyId: company.id } });

  const ruc = makeRucPrivada('09', '220033');
  const created = await call('/api/parties', {
    method: 'POST',
    body: {
      kind: 'PROVEEDOR', idType: 'RUC', identification: ruc, name: 'Ferretería El Tornillo',
      commercialName: 'El Tornillo', phone: '042555010', creditDays: '30', creditLimit: '',
      active: true, relatedParty: false, blocked: false, recordId: '',
    },
  });
  assert.equal(created.kind, 'PROVEEDOR');
  assert.equal(created.company_id, company.id);
  assert.equal(created.identification, ruc);
  assert.equal(created.active, 1);

  let list = await call('/api/parties?kind=PROVEEDOR');
  assert.equal(list.items.filter((p) => p.name === 'Ferretería El Tornillo').length, 1);
  assert.equal((await call('/api/parties?kind=CLIENTE')).items.some((p) => p.identification === ruc), false);

  const edited = await call('/api/parties/' + created.id, {
    method: 'PUT',
    body: { kind: 'PROVEEDOR', idType: 'RUC', identification: ruc, name: 'Ferretería El Tornillo Cía. Ltda.', creditDays: 45, active: true },
  });
  assert.equal(edited.name, 'Ferretería El Tornillo Cía. Ltda.');
  assert.equal(edited.credit_days, 45);
  list = await call('/api/parties?kind=PROVEEDOR');
  assert.ok(list.items.some((p) => p.id === created.id && p.name === 'Ferretería El Tornillo Cía. Ltda.'));

  await assert.rejects(
    () => call('/api/parties', { method: 'POST', body: { kind: 'PROVEEDOR', idType: 'RUC', identification: ruc, name: 'Duplicado' } }),
    /Ya existe un registro con esa identificación/
  );
  await assert.rejects(
    () => call('/api/parties', { method: 'POST', body: { kind: 'PROVEEDOR', idType: 'RUC', identification: '123', name: 'RUC corto' } }),
    /13 dígitos/
  );

  const cedula = makeCedula('17', '0543210');
  const client = await call('/api/parties', {
    method: 'POST',
    body: { kind: 'CLIENTE', idType: 'CEDULA', identification: cedula, name: 'María Pérez', creditDays: 0, active: true },
  });
  assert.equal(client.kind, 'CLIENTE');
  const clients = await call('/api/parties?kind=CLIENTE');
  assert.ok(clients.items.some((p) => p.id === client.id && p.identification === cedula));
  const renamed = await call('/api/parties/' + client.id, {
    method: 'PUT',
    body: { kind: 'CLIENTE', idType: 'CEDULA', identification: cedula, name: 'María Pérez Vinueza', active: true },
  });
  assert.equal(renamed.name, 'María Pérez Vinueza');

  const other = await call('/api/companies', {
    method: 'POST',
    body: { name: 'Otra empresa', ruc: makeRucPrivada('01', '330044'), obligado: true, regimen: 'GENERAL' },
  });
  await call('/api/session/company', { method: 'POST', body: { companyId: other.id } });
  const elsewhere = await call('/api/parties?kind=PROVEEDOR');
  assert.equal(elsewhere.items.some((p) => p.identification === ruc), false);
  await call('/api/session/company', { method: 'POST', body: { companyId: company.id } });
  const back = await call('/api/parties?kind=PROVEEDOR');
  assert.equal(back.items.some((p) => p.id === created.id), true);

  const row = await getDb().get('SELECT name, company_id, kind FROM parties WHERE id = ?', [created.id]);
  assert.equal(row.name, 'Ferretería El Tornillo Cía. Ltda.');
  assert.equal(row.company_id, company.id);
  assert.equal(row.kind, 'PROVEEDOR');

  const product = await call('/api/products', {
    method: 'POST',
    body: { code: 'TOR-1', name: 'Tornillo', kind: 'BIEN', ivaRate: 15, price: '1.50', inventoriable: true, active: true },
  });
  assert.equal(product.code, 'TOR-1');
  const products = await call('/api/products');
  assert.ok(products.items.some((p) => p.id === product.id));

  } finally {
    started.server.close();
    await started.db.close();
    delete process.env.CONTABLE_DESKTOP;
  }
});

test('el formulario de maestros no usa un campo name=id que tape el id del formulario', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(source, /getAttribute\('id'\) !== 'modal-form'/);
  assert.doesNotMatch(source, /name="id"/);
  assert.match(source, /name="recordId"/);
  assert.match(source, /data-form-error/);
});
