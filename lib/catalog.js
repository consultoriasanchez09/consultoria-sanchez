'use strict';

const path = require('path');
const multer = require('multer');
const { ensureUploads, single, uploadCover, uploadTask, removeStored, sendStored } = require('./files');
const quizFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } }).single('file');

const MAX_ATTEMPTS = 3;
const INCLUDES = ['Video narrado', 'Manual PDF', 'Evaluación', 'Tareas', 'Certificado'];

function slugify(value) {
  const s = String(value || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return s;
}

function ensureCatalog(db) {
  const have = new Set(db.prepare('PRAGMA table_info(courses)').all().map(c => c.name));
  const add = [
    ['price', 'REAL NOT NULL DEFAULT 0'],
    ['slug', "TEXT NOT NULL DEFAULT ''"],
    ['published', 'INTEGER NOT NULL DEFAULT 0'],
    ['short_description', "TEXT NOT NULL DEFAULT ''"],
    ['temario', "TEXT NOT NULL DEFAULT ''"],
    ['cover_path', "TEXT NOT NULL DEFAULT ''"],
    ['tareas', "TEXT NOT NULL DEFAULT ''"]
  ];
  for (const [name, def] of add) {
    if (!have.has(name)) db.exec(`ALTER TABLE courses ADD COLUMN ${name} ${def}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS course_quizzes(
      course_id INTEGER PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
      questions TEXT NOT NULL,
      pass_mark INTEGER NOT NULL DEFAULT 70
    );
    CREATE TABLE IF NOT EXISTS course_quiz_attempts(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      answers TEXT NOT NULL,
      score REAL NOT NULL,
      passed INTEGER NOT NULL,
      submitted_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS course_task_files(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      stored_name TEXT NOT NULL,
      original_name TEXT,
      mime TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const rows = db.prepare("SELECT id, title, slug FROM courses").all();
  const taken = new Set(rows.map(r => r.slug).filter(Boolean));
  const setSlug = db.prepare('UPDATE courses SET slug=? WHERE id=?');
  for (const row of rows) {
    if (row.slug) continue;
    let base = slugify(row.title) || ('curso-' + row.id);
    let slug = base;
    let n = 2;
    while (taken.has(slug)) slug = base + '-' + n++;
    taken.add(slug);
    setSlug.run(slug, row.id);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS courses_slug_unique ON courses(slug) WHERE slug <> ''");
}

function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

function priceLabel(n) {
  const x = money(n);
  return Number.isInteger(x) ? String(x) : x.toFixed(2);
}

function asBool(value) {
  if (value === true || value === 1) return 1;
  const s = String(value ?? '').trim().toLowerCase();
  return ['1', 'true', 'on', 'si', 'sí', 'yes'].includes(s) ? 1 : 0;
}

function readFields(body, prev) {
  const src = body || {};
  const title = src.title == null ? (prev ? prev.title : '') : String(src.title).trim();
  const area = src.area == null ? (prev ? prev.area || '' : '') : String(src.area).trim();
  const description = src.description == null ? (prev ? prev.description || '' : '') : String(src.description);
  const short_description = src.short_description == null ? (prev ? prev.short_description || '' : '') : String(src.short_description);
  const temario = src.temario == null ? (prev ? prev.temario || '' : '') : String(src.temario);
  const tareas = src.tareas == null ? (prev ? prev.tareas || '' : '') : String(src.tareas);
  const price = src.price == null || src.price === '' ? (prev ? money(prev.price) : 0) : money(src.price);
  const published = src.published == null ? (prev ? (prev.published ? 1 : 0) : 0) : asBool(src.published);
  let slug = src.slug == null ? (prev ? prev.slug : '') : slugify(src.slug);
  if (!slug) slug = slugify(title);
  return { title, area, description, short_description, temario, tareas, price, published, slug };
}

function validateCourse(fields, db, exceptId) {
  if (!fields.title || fields.title.length < 3) return 'El título es obligatorio.';
  if (!Number.isFinite(fields.price) || fields.price < 0) return 'El precio debe ser un número en dólares, cero o mayor.';
  if (!fields.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.slug)) return 'El slug solo puede usar minúsculas, números y guiones.';
  const clash = db.prepare('SELECT id FROM courses WHERE slug=? AND id<>?').get(fields.slug, exceptId || 0);
  if (clash) return 'Ya existe un curso con ese slug.';
  return '';
}

function insertCourse(db, body) {
  const fields = readFields(body, null);
  const error = validateCourse(fields, db, 0);
  if (error) return { error };
  const id = db.prepare(`INSERT INTO courses(title, area, description, short_description, temario, tareas, price, slug, published)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(
    fields.title, fields.area, fields.description, fields.short_description, fields.temario, fields.tareas,
    fields.price, fields.slug, fields.published
  ).lastInsertRowid;
  return { id };
}

function updateCourse(db, id, body) {
  const prev = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
  if (!prev) return { error: 'Curso no encontrado', status: 404 };
  const fields = readFields(body, prev);
  const error = validateCourse(fields, db, id);
  if (error) return { error };
  db.prepare(`UPDATE courses SET title=?, area=?, description=?, short_description=?, temario=?, tareas=?, price=?, slug=?, published=? WHERE id=?`)
    .run(fields.title, fields.area, fields.description, fields.short_description, fields.temario, fields.tareas, fields.price, fields.slug, fields.published, id);
  return { ok: true };
}

function normalizeQuiz(raw) {
  const pass = raw && raw.pass_mark != null ? Number(raw.pass_mark) : 70;
  if (!Number.isFinite(pass) || pass < 0 || pass > 100) throw new Error('La nota mínima debe estar entre 0 y 100.');
  const list = Array.isArray(raw) ? raw : raw && raw.questions;
  if (!Array.isArray(list) || !list.length) throw new Error('El cuestionario necesita al menos una pregunta.');
  const questions = list.map((q, i) => {
    const pregunta = String((q && (q.pregunta || q.q)) || '').trim();
    const opciones = Array.isArray(q && (q.opciones || q.options)) ? (q.opciones || q.options).map(o => String(o)) : [];
    let correcta = q ? q.correcta : undefined;
    if (typeof correcta === 'string' && opciones.includes(correcta)) correcta = opciones.indexOf(correcta);
    correcta = Number(correcta);
    if (!pregunta || opciones.length < 2 || !Number.isInteger(correcta) || correcta < 0 || correcta >= opciones.length) {
      throw new Error(`La pregunta ${i + 1} debe tener texto, al menos dos opciones y una respuesta correcta.`);
    }
    return { pregunta, opciones, correcta };
  });
  return { questions, pass_mark: Math.round(pass) };
}

function loadQuiz(db, courseId) {
  const row = db.prepare('SELECT * FROM course_quizzes WHERE course_id=?').get(courseId);
  if (!row) return null;
  return { pass_mark: row.pass_mark, questions: JSON.parse(row.questions) };
}

function saveQuiz(db, courseId, raw) {
  const quiz = normalizeQuiz(raw);
  db.prepare(`INSERT INTO course_quizzes(course_id, questions, pass_mark) VALUES(?,?,?)
    ON CONFLICT(course_id) DO UPDATE SET questions=excluded.questions, pass_mark=excluded.pass_mark`)
    .run(courseId, JSON.stringify(quiz.questions), quiz.pass_mark);
  return quiz;
}

function publicQuiz(quiz) {
  if (!quiz) return null;
  return {
    pass_mark: quiz.pass_mark,
    total: quiz.questions.length,
    questions: quiz.questions.map(q => ({ pregunta: q.pregunta, opciones: q.opciones }))
  };
}

function attemptSummary(db, userId, courseId, passMark) {
  const rows = db.prepare('SELECT score, passed, submitted_at FROM course_quiz_attempts WHERE user_id=? AND course_id=? ORDER BY id').all(userId, courseId);
  const best = rows.reduce((m, r) => Math.max(m, r.score), 0);
  const approved = rows.some(r => r.passed === 1);
  return {
    used: rows.length,
    max: MAX_ATTEMPTS,
    best: rows.length ? best : null,
    approved,
    pass_mark: passMark,
    canTake: !approved && rows.length < MAX_ATTEMPTS
  };
}

function grade(quiz, answers) {
  if (!Array.isArray(answers) || answers.length !== quiz.questions.length) {
    return { error: 'Responda todas las preguntas.' };
  }
  let correct = 0;
  const clean = answers.map(a => Number(a));
  quiz.questions.forEach((q, i) => {
    if (clean[i] === q.correcta) correct++;
  });
  const score = Math.round((correct / quiz.questions.length) * 100);
  return { clean, score, passed: score >= quiz.pass_mark };
}

function coverUrl(course) {
  return course.cover_path ? '/portadas/' + encodeURIComponent(course.cover_path) : null;
}

function lessonPreview(db, courseId) {
  const row = db.prepare(`SELECT f.id FROM lesson_files f JOIN lessons l ON l.id=f.lesson_id
    WHERE l.course_id=? AND (f.mime LIKE 'image/%' OR f.kind='image') ORDER BY f.id LIMIT 1`).get(courseId);
  return row ? '/api/cursos/vista/' + row.id : null;
}

function cardImage(db, course) {
  return coverUrl(course) || lessonPreview(db, course.id);
}

function publicCard(db, course) {
  return {
    id: course.id,
    title: course.title,
    slug: course.slug,
    area: course.area || '',
    description: course.description || '',
    short_description: course.short_description || '',
    price: money(course.price),
    priceLabel: priceLabel(course.price),
    image: cardImage(db, course)
  };
}

function publicDetail(db, course) {
  return {
    ...publicCard(db, course),
    temario: course.temario || '',
    includes: INCLUDES
  };
}

function mimeOf(name, fallback) {
  const ext = path.extname(String(name || '')).toLowerCase();
  const map = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
  return map[ext] || fallback || 'application/octet-stream';
}

function removeCourseExtras(db, courseId) {
  const course = db.prepare('SELECT cover_path FROM courses WHERE id=?').get(courseId);
  if (course && course.cover_path) removeStored('portadas', course.cover_path);
  const files = db.prepare('SELECT stored_name FROM course_task_files WHERE course_id=?').all(courseId);
  for (const file of files) removeStored('tareas', file.stored_name);
}

function mountCatalog(app, adminRouter, db, auth) {
  ensureUploads();

  app.get('/api/cursos', (req, res) => {
    const rows = db.prepare('SELECT * FROM courses WHERE published=1 ORDER BY title').all();
    res.json(rows.map(c => publicCard(db, c)));
  });

  app.get('/api/cursos/vista/:id', (req, res) => {
    const row = db.prepare(`SELECT f.* FROM lesson_files f JOIN lessons l ON l.id=f.lesson_id JOIN courses c ON c.id=l.course_id
      WHERE f.id=? AND c.published=1 AND (f.mime LIKE 'image/%' OR f.kind='image')`).get(+req.params.id);
    if (!row || !row.stored_name) return res.status(404).json({ error: 'No encontrado' });
    sendStored(req, res, 'lecciones', row.stored_name, row.mime || 'image/jpeg', row.original_name);
  });

  app.get('/api/cursos/:slug', (req, res) => {
    const course = db.prepare('SELECT * FROM courses WHERE slug=? AND published=1').get(req.params.slug);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    res.json(publicDetail(db, course));
  });

  app.get('/portadas/:name', (req, res) => {
    const name = path.basename(req.params.name);
    const row = db.prepare('SELECT cover_path FROM courses WHERE cover_path=?').get(name);
    if (!row) return res.status(404).json({ error: 'No encontrado' });
    sendStored(req, res, 'portadas', name, mimeOf(name, 'image/jpeg'), name);
  });

  function enrolled(user, courseId) {
    if (user.role === 'admin') return true;
    return !!db.prepare('SELECT 1 FROM enrollments WHERE user_id=? AND course_id=?').get(user.id, courseId);
  }

  app.get('/api/my/courses/:id/evaluacion', auth, (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'No encontrado' });
    if (!enrolled(req.user, course.id)) return res.status(403).json({ error: 'No está inscrito en este curso.' });
    const quiz = loadQuiz(db, course.id);
    const summary = attemptSummary(db, req.user.id, course.id, quiz ? quiz.pass_mark : 70);
    res.json({ quiz: summary.canTake ? publicQuiz(quiz) : (quiz ? { pass_mark: quiz.pass_mark, total: quiz.questions.length, questions: [] } : null), ...summary });
  });

  app.post('/api/my/courses/:id/evaluacion', auth, (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'No encontrado' });
    if (!enrolled(req.user, course.id)) return res.status(403).json({ error: 'No está inscrito en este curso.' });
    const quiz = loadQuiz(db, course.id);
    if (!quiz) return res.status(404).json({ error: 'Este curso todavía no tiene evaluación.' });
    const summary = attemptSummary(db, req.user.id, course.id, quiz.pass_mark);
    if (!summary.canTake) return res.status(400).json({ error: summary.approved ? 'Ya aprobó esta evaluación.' : 'Ya usó los 3 intentos.' });
    const graded = grade(quiz, req.body && req.body.answers);
    if (graded.error) return res.status(400).json({ error: graded.error });
    db.prepare('INSERT INTO course_quiz_attempts(user_id, course_id, answers, score, passed) VALUES(?,?,?,?,?)')
      .run(req.user.id, course.id, JSON.stringify(graded.clean), graded.score, graded.passed ? 1 : 0);
    const next = attemptSummary(db, req.user.id, course.id, quiz.pass_mark);
    res.json({ score: graded.score, passed: graded.passed, ...next });
  });

  app.post('/api/my/courses/:id/tarea', auth, single(uploadTask, 'file', 10), (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'No encontrado' });
    if (!enrolled(req.user, course.id)) {
      if (req.file) removeStored('tareas', req.file.filename);
      return res.status(403).json({ error: 'No está inscrito en este curso.' });
    }
    if (!req.file) return res.status(400).json({ error: 'Adjunte el archivo de la tarea.' });
    const id = db.prepare('INSERT INTO course_task_files(user_id, course_id, stored_name, original_name, mime) VALUES(?,?,?,?,?)')
      .run(req.user.id, course.id, req.file.filename, req.file.originalname, req.file.mimetype || mimeOf(req.file.originalname)).lastInsertRowid;
    res.json({ id });
  });

  app.get('/api/my/tareas/:id', auth, (req, res) => {
    const row = db.prepare('SELECT * FROM course_task_files WHERE id=?').get(+req.params.id);
    if (!row) return res.status(404).json({ error: 'No encontrado' });
    if (req.user.role !== 'admin' && row.user_id !== req.user.id) return res.status(403).json({ error: 'Prohibido' });
    sendStored(req, res, 'tareas', row.stored_name, row.mime, row.original_name);
  });

  adminRouter.get('/courses/:id', (req, res) => {
    const course = db.prepare('SELECT * FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    const quiz = loadQuiz(db, course.id);
    const entregas = db.prepare(`SELECT t.id, t.original_name, t.mime, t.created_at, u.name, u.email
      FROM course_task_files t JOIN users u ON u.id=t.user_id WHERE t.course_id=? ORDER BY t.id DESC`).all(course.id);
    res.json({
      ...course,
      published: !!course.published,
      price: money(course.price),
      cover: coverUrl(course),
      quiz: quiz ? { pass_mark: quiz.pass_mark, questions: quiz.questions } : null,
      entregas
    });
  });

  adminRouter.patch('/courses/:id', (req, res) => {
    const result = updateCourse(db, +req.params.id, req.body);
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    res.json({ ok: true });
  });

  adminRouter.post('/courses/:id/portada', single(uploadCover, 'file', 8), (req, res) => {
    const course = db.prepare('SELECT * FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    if (!req.file) return res.status(400).json({ error: 'Adjunte una imagen JPG, PNG o WebP.' });
    if (course.cover_path) removeStored('portadas', course.cover_path);
    db.prepare('UPDATE courses SET cover_path=? WHERE id=?').run(req.file.filename, course.id);
    res.json({ ok: true, cover: '/portadas/' + encodeURIComponent(req.file.filename) });
  });

  adminRouter.put('/courses/:id/quiz', (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    try {
      const quiz = saveQuiz(db, course.id, req.body || {});
      res.json({ ok: true, total: quiz.questions.length, pass_mark: quiz.pass_mark });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  adminRouter.post('/courses/:id/quiz', (req, res) => {
    quizFile(req, res, err => {
      if (err) return res.status(400).json({ error: 'No se pudo leer el archivo del cuestionario.' });
      const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
      if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
      let raw = req.body;
      try {
        if (req.file) raw = JSON.parse(req.file.buffer.toString('utf8'));
        else if (req.body && typeof req.body.quiz === 'string') raw = JSON.parse(req.body.quiz);
      } catch {
        return res.status(400).json({ error: 'El JSON del cuestionario no se pudo leer.' });
      }
      try {
        const quiz = saveQuiz(db, course.id, raw || {});
        res.json({ ok: true, total: quiz.questions.length, pass_mark: quiz.pass_mark });
      } catch (e) {
        res.status(400).json({ error: e.message });
      }
    });
  });

  adminRouter.put('/courses/:id/tareas', (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    db.prepare('UPDATE courses SET tareas=? WHERE id=?').run(String((req.body && req.body.tareas) || ''), course.id);
    res.json({ ok: true });
  });

  adminRouter.get('/courses/:id/entregas', (req, res) => {
    const course = db.prepare('SELECT id FROM courses WHERE id=?').get(+req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso no encontrado' });
    const rows = db.prepare(`SELECT t.id, t.original_name, t.mime, t.created_at, u.name, u.email
      FROM course_task_files t JOIN users u ON u.id=t.user_id WHERE t.course_id=? ORDER BY t.id DESC`).all(course.id);
    res.json(rows);
  });

  adminRouter.get('/entregas/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM course_task_files WHERE id=?').get(+req.params.id);
    if (!row) return res.status(404).json({ error: 'No encontrado' });
    sendStored(req, res, 'tareas', row.stored_name, row.mime, row.original_name);
  });
}

function studentExtras(db, user, course) {
  const quiz = loadQuiz(db, course.id);
  const summary = attemptSummary(db, user.id, course.id, quiz ? quiz.pass_mark : 70);
  const entregas = db.prepare('SELECT id, original_name, mime, created_at FROM course_task_files WHERE user_id=? AND course_id=? ORDER BY id DESC').all(user.id, course.id);
  return {
    tareas: course.tareas || '',
    quiz: quiz ? { ...(summary.canTake ? publicQuiz(quiz) : { pass_mark: quiz.pass_mark, total: quiz.questions.length, questions: [] }), ...summary } : null,
    entregas
  };
}

module.exports = {
  ensureCatalog, insertCourse, updateCourse, removeCourseExtras, mountCatalog, studentExtras,
  INCLUDES, priceLabel
};
