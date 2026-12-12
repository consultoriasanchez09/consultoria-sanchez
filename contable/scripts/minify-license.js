const fs = require('fs');
const path = require('path');
const { minify } = require('terser');

async function run() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'license.js'), 'utf8');
  const out = await minify(source, { compress: true, mangle: true });
  if (!out.code) throw new Error('No se pudo minificar la licencia.');
  fs.writeFileSync(path.join(__dirname, '..', 'desktop', 'license.min.js'), out.code);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
