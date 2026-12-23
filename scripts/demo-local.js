// DEMO LOCAL con datos inventados: base descartable y un WordPress de mentira. No toca el sitio, la base ni los mails reales.
//   npm run demo   →  http://localhost:3270   (entra solo, como si viniera de Google por Cloudflare)
if (process.env.NODE_ENV === 'production' || process.env.RAILWAY_ENVIRONMENT) { console.error('La demo no corre en producción.'); process.exit(1); }
const http = require('http');
const { levantarBase } = require('./base-descartable');
const PUERTO = Number(process.env.PUERTO_DEMO) || 3270;

// WordPress de mentira: acepta borradores y los recuerda en memoria
function wordpressFalso() {
  let id = 100;
  const posts = new Map([[90, 'publish'], [91, 'draft']]);
  return http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const ruta = u.pathname.replace('/wp-json', '');
      const ok = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.method === 'GET' && ruta === '/wp/v2/categories') return ok(200, [{ id: 3, name: 'Noticias', slug: 'noticias' }, { id: 4, name: 'Guías y consejos', slug: 'guias' }]);
      if (req.method === 'GET' && ruta === '/wp/v2/tags') return ok(200, [{ id: 50, slug: 'publicador' }]);
      if (req.method === 'GET' && ruta === '/wp/v2/posts') return ok(200, [...posts].map(([n, status]) => ({ id: n, status, link: 'https://ejemplo.invalid/blog' })));
      if (req.method === 'POST' && ruta === '/wp/v2/media') return ok(201, { id: id++, source_url: 'https://ejemplo.invalid/img.png' });
      if (req.method === 'POST' && ruta === '/wp/v2/posts') { posts.set(id, 'draft'); return ok(201, { id: id++, link: 'https://ejemplo.invalid/blog', status: 'draft' }); }
      if (req.method === 'DELETE') return ok(200, { deleted: true });
      ok(200, {});
    });
  });
}

(async () => {
  const base = await levantarBase(Number(process.env.PUERTO_BASE_DEMO) || 54362);
  const wp = wordpressFalso().listen(0, '127.0.0.1');
  await new Promise((r) => wp.once('listening', r));
  Object.assign(process.env, { PORT: String(PUERTO), APP_URL: `http://localhost:${PUERTO}`, WP_URL: `http://127.0.0.1:${wp.address().port}`, WP_USER: 'demo', WP_APP_PASSWORD: 'demo' });
  const prisma = require('../src/lib/prisma');
  const { createApp } = require('../src/app');
  const admin = await prisma.user.create({ data: { email: 'admin.demo@myselec.com.ar', name: 'Admin de Demostración', isAdmin: true, passwordHash: 'x' } });
  await prisma.user.create({ data: { email: 'marketing.demo@myselec.com.ar', name: 'Marketing de Demostración', passwordHash: 'x' } });
  await prisma.author.createMany({ data: [{ name: 'Autora Inventada', role: 'Gerenta de Ejemplo', linkUrl: 'https://www.linkedin.com/in/ejemplo' }, { name: 'Autor de Prueba', role: 'Asesor técnico' }, { name: 'Autor Viejo', active: false }] });
  await prisma.draft.createMany({ data: [
    { userId: admin.id, title: 'Cómo elegir un conector para media tensión', wpPostId: 90, wpEditUrl: 'https://ejemplo.invalid/editar', status: 'CREADO', imageCount: 2 },
    { userId: admin.id, title: 'Cinco errores comunes al armar un tablero', wpPostId: 91, wpEditUrl: 'https://ejemplo.invalid/editar', status: 'CREADO', imageCount: 1 },
    { userId: admin.id, title: 'Un borrador que no llegó a la web', status: 'FALLIDO' },
  ] });
  await prisma.guardado.create({ data: { userId: admin.id, title: 'Mantenimiento preventivo: por dónde empezar', html: '<p>Texto de ejemplo a medio escribir.</p>', categoryId: 3 } });
  // Hace de Cloudflare: todos los pedidos llegan con el pase del administrador de la demo
  const cloudflare = { activo: () => true, verificar: async () => ({ email: admin.email }) };
  const s = createApp({ cloudflare }).listen(PUERTO, '127.0.0.1', () => console.log(`Demo con datos inventados en http://localhost:${PUERTO}`));
  const cerrar = () => { wp.close(); s.close(() => prisma.$disconnect().then(() => base.parar()).finally(() => process.exit(0))); };
  process.on('SIGINT', cerrar); process.on('SIGTERM', cerrar);
})().catch((e) => { console.error('No se pudo levantar la demo:', e.message); process.exit(1); });
