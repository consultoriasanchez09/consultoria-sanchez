#!/usr/bin/env node
const fs = require('fs');
const { signLicense } = require('../src/license');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : '';
}

function expiry() {
  if (arg('--vence')) return arg('--vence');
  const days = Number(arg('--dias') || 0);
  if (!(days > 0)) {
    console.error('Indique --vence AAAA-MM-DD o --dias 30');
    process.exit(1);
  }
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

const privada = arg('--privada');
const machine = arg('--equipo');
const cliente = arg('--cliente');
const empresas = Number(arg('--empresas') || 1);
if (!privada || !machine || !cliente) {
  console.error('Uso: node tools/generar-licencia.js --privada license_private_key.pem --equipo ABCD-EFGH-IJKL-MNOP --cliente "Nombre" --empresas 5 --dias 365');
  process.exit(1);
}
const key = signLicense({
  machine, cliente, exp: expiry(), empresas,
}, fs.readFileSync(privada, 'utf8'));
console.log(key);
