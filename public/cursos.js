const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const y = document.getElementById('y');
if (y) y.textContent = new Date().getFullYear();
document.querySelectorAll('#menu a').forEach(a => a.onclick = () => menu.classList.remove('open'));
const root = document.getElementById('root');
const WA = '593990795475';

function money(n) {
  const x = Number(n);
  return Number.isInteger(x) ? String(x) : x.toFixed(2);
}

function buyHref(course) {
  const precio = course.priceLabel || money(course.price);
  const text = `Hola, quiero comprar el curso "${course.title}" ($${precio}). Mis datos: nombre, cedula y correo.`;
  return 'https://wa.me/' + WA + '?text=' + encodeURIComponent(text);
}

function card(c) {
  const img = c.image ? `<img class="cover" src="${esc(c.image)}" alt="">` : '';
  const blurb = c.short_description || c.description || '';
  return `<a class="card course-card" href="/cursos/${esc(c.slug)}">${img}<p class="small">${esc(c.area || 'Curso')}</p><h3>${esc(c.title)}</h3><p>${esc(blurb)}</p><p class="price">$${esc(c.priceLabel || money(c.price))}</p></a>`;
}

async function list() {
  const r = await fetch('/api/cursos');
  const rows = await r.json();
  root.innerHTML = `<h1 class="t">Cursos</h1><p class="sub">Capacitación de Consultoría Sánchez: video narrado, manual, evaluación, tareas y certificado.</p>` +
    (rows.length ? `<div class="grid">${rows.map(card).join('')}</div>` : '<p>Pronto publicaremos nuevos cursos. Escríbanos si quiere reservar un cupo.</p>');
}

async function detail(slug) {
  const r = await fetch('/api/cursos/' + encodeURIComponent(slug));
  if (!r.ok) {
    root.innerHTML = `<h1 class="t">Curso no encontrado</h1><p><a href="/cursos">Volver al catálogo</a></p>`;
    return;
  }
  const c = await r.json();
  document.title = c.title + ' | Consultoría Sánchez';
  const img = c.image ? `<img class="cover hero-cover" src="${esc(c.image)}" alt="">` : '';
  const precio = c.priceLabel || money(c.price);
  root.innerHTML = `<p class="small"><a href="/cursos">Cursos</a></p>
  ${img}
  <p class="small">${esc(c.area || 'Curso')}</p>
  <h1 class="t">${esc(c.title)}</h1>
  <p class="price">$${esc(precio)} USD</p>
  <p>${esc(c.description || c.short_description || '')}</p>
  <h2>Temario</h2>
  <div class="temario">${esc(c.temario || 'El temario se publicará pronto.').replace(/\n/g, '<br>')}</div>
  <h2>Qué incluye</h2>
  <ul>${(c.includes || []).map(item => `<li>${esc(item)}</li>`).join('')}</ul>
  <p><a class="btn btn-aula buy" href="${buyHref(c)}" target="_blank" rel="noopener">Comprar curso - $${esc(precio)}</a></p>
  <p class="small">La compra se coordina por WhatsApp. Luego recibe el acceso al Aula Virtual.</p>`;
}

const slug = location.pathname.split('/').filter(Boolean)[1] || '';
if (slug) detail(slug); else list();
