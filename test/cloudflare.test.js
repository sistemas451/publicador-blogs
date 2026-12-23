// Ingreso por Cloudflare Access. Las claves y los pases se generan acá mismo; nada sale a internet. Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const prisma = require('../src/lib/prisma');
const { config, validarCloudflare } = require('../src/config');
const { createApp } = require('../src/app');
const { crearCloudflare } = require('../src/services/cloudflare');

const EQUIPO = 'https://myselec.cloudflareaccess.com';
const AUD = 'aud-del-publicador-de-prueba';
const SUF = crypto.randomBytes(4).toString('hex');
const mail = (n) => `${n}-${SUF}@prueba.invalid`;
const propia = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ajena = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function pase(datos, clave = propia.privateKey) {
  const ahora = Math.floor(Date.now() / 1000);
  const c = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: EQUIPO, aud: [AUD], exp: ahora + 3600, ...datos })}`;
  return `${c}.${crypto.sign('RSA-SHA256', Buffer.from(c), clave).toString('base64url')}`;
}
let server, base;
const pedir = async (metodo, ruta, { token, cookie, cuerpo } = {}) => {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'cf-access-jwt-assertion': token } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: metodo === 'GET' ? undefined : JSON.stringify(cuerpo || {}),
  });
  const t = await r.text();
  let json = null; try { json = JSON.parse(t); } catch { /* no es JSON */ }
  return { status: r.status, json, headers: r.headers, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('sesion=') && c.length > 8) };
};
const entrar = (n) => pedir('POST', '/api/auth/cloudflare', { token: pase({ email: mail(n) }) });

test.before(async () => {
  const cfg = { cloudflare: { equipo: EQUIPO, aud: AUD } };
  config.cloudflare = cfg.cloudflare;
  const claves = [{ ...propia.publicKey.export({ format: 'jwk' }), kid: 'k1' }];
  server = createApp({ cloudflare: crearCloudflare({ cfg, buscarClaves: async () => claves }) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await prisma.user.createMany({ data: [
    { email: mail('admin'), name: 'Admin', isAdmin: true, passwordHash: 'x' },
    { email: mail('romi'), name: 'Marketing', passwordHash: 'x' },
    { email: mail('baja'), name: 'De baja', active: false, passwordHash: 'x' },
  ] });
});
test.after(async () => {
  server.close();
  await prisma.loginLog.deleteMany({ where: { email: { endsWith: `-${SUF}@prueba.invalid` } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${SUF}@prueba.invalid` } } });
  await prisma.$disconnect();
});

test('sin pase, o con un pase falso, no se llega a nada salvo la salud', async () => {
  for (const ruta of ['/', '/app.js', '/api/auth/me', '/api/drafts']) {
    assert.strictEqual((await pedir('GET', ruta)).status, 403, ruta);
    assert.strictEqual((await pedir('GET', ruta, { token: pase({ email: mail('admin') }, ajena.privateKey) })).status, 403, ruta);
  }
  assert.strictEqual((await pedir('GET', '/api/health')).status, 200);
});
test('quien está dado de alta entra directo; queda registrado', async () => {
  const r = await entrar('romi');
  assert.strictEqual(r.status, 200);
  assert.ok(r.cookie);
  const me = await pedir('GET', '/api/auth/me', { token: pase({ email: mail('romi') }), cookie: r.cookie });
  assert.strictEqual(me.json.user.email, mail('romi'));
  assert.strictEqual(await prisma.loginLog.count({ where: { email: mail('romi'), success: true } }), 1);
});
test('con pase válido pero sin alta, o dado de baja, no entra', async () => {
  for (const n of ['nadie', 'baja']) {
    const r = await entrar(n);
    assert.strictEqual(r.status, 403, n);
    assert.strictEqual(r.cookie, undefined);
  }
});
test('la sesión de una persona no sirve con el pase de otra', async () => {
  const { cookie } = await entrar('admin');
  assert.strictEqual((await pedir('GET', '/api/auth/me', { cookie, token: pase({ email: mail('romi') }) })).status, 401);
});
test('las rutas de contraseña dejan de existir', async () => {
  for (const ruta of ['login', 'forgot', 'reset', 'accept-invite', 'check-token']) {
    for (const r of [ruta, `${ruta}/`, ruta.toUpperCase()]) assert.strictEqual((await pedir('POST', `/api/auth/${r}`, { token: pase({ email: mail('romi') }) })).status, 404, r);
  }
});
test('salir cierra también la sesión de Cloudflare y vuelve al portal', async () => {
  const { cookie } = await entrar('romi');
  const r = await pedir('POST', '/api/auth/logout', { cookie, token: pase({ email: mail('romi') }) });
  assert.strictEqual(r.json.salida, `${EQUIPO}/cdn-cgi/access/logout?returnTo=${encodeURIComponent(config.portalUrl)}`);
});
test('el administrador da de alta sin contraseña ni mail, y esa persona ya puede entrar', async () => {
  const { cookie } = await entrar('admin');
  const token = pase({ email: mail('admin') });
  const alta = await pedir('POST', '/api/users/invite', { token, cookie, cuerpo: { email: mail('nueva'), name: 'Nueva' } });
  assert.strictEqual(alta.status, 201);
  assert.strictEqual(alta.json.user.pendiente, false);
  assert.strictEqual((await pedir('POST', '/api/users/invite', { token, cookie, cuerpo: { email: mail('nueva'), name: 'Nueva' } })).status, 409);
  assert.strictEqual((await entrar('nueva')).status, 200);
});
test('Cloudflare a medias o con dirección rara: el servidor no arranca', () => {
  assert.throws(() => validarCloudflare({ equipo: EQUIPO, aud: '' }), /CF_ACCESS/);
  assert.throws(() => validarCloudflare({ equipo: '', aud: AUD }), /CF_ACCESS/);
  assert.throws(() => validarCloudflare({ equipo: 'https://sitio-falso.example', aud: AUD }), /CF_ACCESS/);
  validarCloudflare({ equipo: EQUIPO, aud: AUD });
  validarCloudflare({ equipo: '', aud: '' });
});
