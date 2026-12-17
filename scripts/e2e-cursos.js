'use strict';

const { spawn } = require('child_process');
const path = require('path');

const PORT = 3473;
const BASE = 'http://127.0.0.1:' + PORT;
const DB = '/tmp/cursos-e2e-' + Date.now() + '.db';
const PASSWORD = 'CambiarEsta2026!';
const results = [];

function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra: extra || '' });
  if (!cond) console.error('FAIL', name, extra || '');
  else console.log('OK  ', name);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function client() {
  const jar = new Map();
  return async function req(url, opts = {}) {
    const headers = new Headers(opts.headers || {});
    if (jar.size) headers.set('cookie', [...jar.entries()].map(([k, v]) => k + '=' + v).join('; '));
    let body = opts.body;
    if (body && !(body instanceof FormData) && typeof body !== 'string' && !Buffer.isBuffer(body)) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(body);
    }
    const res = await fetch(BASE + url, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
    const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const pair = c.split(';')[0];
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
    return { status: res.status, json, text: buf.toString('utf8'), buf, headers: res.headers };
  };
}

let log = '';
let child;
async function main() {
  child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: PASSWORD, NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50 && !log.includes('Consultoría Sánchez'); i++) await sleep(100);
  check('servidor arranca', log.includes('Consultoría Sánchez'), log.slice(-300));

  const admin = client();
  const pub = client();
  check('catálogo vacío al inicio', (await pub('/api/cursos')).json.length === 0);
  check('login admin', (await admin('/api/login', { body: { username: 'admin', password: PASSWORD } })).status === 200);

  const created = await admin('/api/admin/courses', { body: {
    title: 'Nómina y décimos',
    area: 'Contabilidad',
    description: 'Cómo calcular la nómina mensual y los décimos.',
    short_description: 'Nómina práctica para empleadores.',
    temario: '1. Rol de pagos\n2. Décimo tercero',
    price: 10,
    slug: 'nomina-y-decimos',
    published: true,
    tareas: '## Entrega\n- Suba el rol de pagos en PDF.'
  }});
  check('crea curso publicado', created.status === 200 && created.json.id, JSON.stringify(created.json));
  const id = created.json.id;
  const hidden = await admin('/api/admin/courses', { body: { title: 'Borrador interno', price: 5 } });
  check('el borrador no sale en el catálogo', hidden.status === 200 && (await pub('/api/cursos')).json.length === 1 && (await pub('/api/cursos')).json[0].slug === 'nomina-y-decimos');
  const detail = await pub('/api/cursos/nomina-y-decimos');
  check('la ficha pública trae temario y precio', detail.status === 200 && detail.json.price === 10 && detail.json.temario.includes('Décimo') && detail.json.includes.includes('Certificado') && !detail.json.tareas);
  check('slug repetido', (await admin('/api/admin/courses', { body: { title: 'Otra nómina larga', slug: 'nomina-y-decimos' } })).status === 400);

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const cover = new FormData();
  cover.append('file', new Blob([png], { type: 'image/png' }), 'portada.png');
  check('sube portada', (await admin('/api/admin/courses/' + id + '/portada', { body: cover })).status === 200);
  const listed = await pub('/api/cursos');
  check('la tarjeta muestra la portada', listed.json[0].image && listed.json[0].image.startsWith('/portadas/'));
  const img = await pub(listed.json[0].image);
  check('la portada es pública', img.status === 200 && img.buf[0] === 0x89);

  const lesson = await admin('/api/admin/lessons', { body: { course_id: id, title: 'Clase 1', content: 'Video de nómina', position: 1 } });
  check('crea clase', lesson.status === 200 && lesson.json.id);
  const pdf = new FormData();
  pdf.append('kind', 'pdf');
  pdf.append('title', 'Manual');
  pdf.append('file', new Blob(['%PDF-1.4\n%manual\n'], { type: 'application/pdf' }), 'manual.pdf');
  check('sube PDF de la clase', (await admin('/api/admin/lessons/' + lesson.json.id + '/files', { body: pdf })).status === 200);

  const quiz = { pass_mark: 70, questions: [
    { pregunta: '¿Cuántos décimos hay?', opciones: ['Uno', 'Dos', 'Tres'], correcta: 1 },
    { pregunta: 'El rol se paga', opciones: ['Anual', 'Mensual'], correcta: 1 }
  ]};
  check('guarda el cuestionario', (await admin('/api/admin/courses/' + id + '/quiz', { method: 'PUT', body: quiz })).status === 200);
  const ficha = await admin('/api/admin/courses/' + id);
  check('la ficha de admin no es pública', ficha.status === 200 && ficha.json.quiz.questions[0].correcta === 1 && ficha.json.published === true);

  const student = client();
  check('login estudiante', (await student('/api/login', { body: { username: 'estudiante', password: 'Estudiante2026' } })).status === 200);
  await admin('/api/admin/enroll', { body: { user_id: 2, course_id: id } });
  const mine = await student('/api/my/courses/' + id);
  check('el estudiante no ve la respuesta correcta', mine.status === 200 && mine.json.quiz.canTake && mine.json.quiz.questions.length === 2 && mine.json.quiz.questions[0].correcta == null && mine.json.tareas.includes('rol de pagos'));
  const fail = await student('/api/my/courses/' + id + '/evaluacion', { body: { answers: [0, 0] } });
  check('un intento bajo no aprueba', fail.status === 200 && fail.json.score === 0 && fail.json.passed === false && fail.json.approved === false);
  const ok = await student('/api/my/courses/' + id + '/evaluacion', { body: { answers: [1, 1] } });
  check('70 % o más aprueba', ok.status === 200 && ok.json.score === 100 && ok.json.passed === true && ok.json.approved === true);
  check('no sigue evaluando después de aprobar', (await student('/api/my/courses/' + id + '/evaluacion', { body: { answers: [1, 1] } })).status === 400);

  const other = await admin('/api/admin/students', { body: { name: 'Ana Intentos', username: 'ana-intentos', password: 'ClaveSegura1' } });
  await admin('/api/admin/enroll', { body: { user_id: other.json.id, course_id: id } });
  const ana = client();
  await ana('/api/login', { body: { username: 'ana-intentos', password: 'ClaveSegura1' } });
  for (let i = 0; i < 3; i++) await ana('/api/my/courses/' + id + '/evaluacion', { body: { answers: [0, 0] } });
  check('al tercer fallo se cierran los intentos', (await ana('/api/my/courses/' + id + '/evaluacion', { body: { answers: [1, 1] } })).status === 400);

  const task = new FormData();
  task.append('file', new Blob(['%PDF-1.4\n%tarea\n'], { type: 'application/pdf' }), 'rol.pdf');
  const sent = await student('/api/my/courses/' + id + '/tarea', { body: task });
  check('el estudiante entrega la tarea', sent.status === 200 && sent.json.id);
  const bad = new FormData();
  bad.append('file', new Blob(['no'], { type: 'text/plain' }), 'notas.txt');
  check('rechaza un tipo que no es de la tarea', (await student('/api/my/courses/' + id + '/tarea', { body: bad })).status === 400);
  const entregas = await admin('/api/admin/courses/' + id + '/entregas');
  check('admin ve la entrega', entregas.status === 200 && entregas.json.some(t => t.original_name === 'rol.pdf'));
  const down = await admin('/api/admin/entregas/' + sent.json.id);
  check('admin descarga la entrega', down.status === 200 && down.buf.includes(Buffer.from('%PDF')));

  const page = await pub('/cursos/nomina-y-decimos');
  const js = await pub('/cursos.js');
  check('la página y el botón de compra existen', page.status === 200 && page.text.includes('cursos.js') && js.text.includes('Comprar curso - $') && js.text.includes('593990795475') && js.text.includes('Mis datos: nombre, cedula y correo.'));
  const home = await pub('/');
  check('el inicio enlaza el catálogo', home.status === 200 && home.text.includes('href="/cursos"') && home.text.includes('id="homeCursos"'));
  check('el catálogo exige nada secreto', (await pub('/api/cursos/no-existe')).status === 404);
  check('la evaluación exige sesión', (await pub('/api/my/courses/' + id + '/evaluacion')).status === 401);

  const failed = results.filter(r => !r.ok);
  console.log('\n' + results.filter(r => r.ok).length + '/' + results.length + ' checks');
  child.kill();
  if (failed.length) process.exit(1);
}

main().catch(err => { console.error(err); console.error(log.slice(-1500)); if (child) child.kill(); process.exit(1); });
