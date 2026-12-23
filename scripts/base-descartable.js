// PostgreSQL real y descartable para las pruebas y la demo: nunca se usa la base de verdad. Pisa las variables del .env
// (base, WordPress y mail) ANTES de cargar la aplicación.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const puertoLibre = (puerto) => new Promise((ok) => {
  const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(puerto, '127.0.0.1');
});

async function levantarBase(puerto) {
  if (!(await puertoLibre(puerto))) throw new Error(`El puerto ${puerto} está ocupado: quedó abierta otra prueba o demo.`);
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publicador-pg-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'solo-para-pruebas', port: puerto, persistent: false, onLog: () => {}, onError: () => {} });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('publicador_prueba');
  const url = `postgresql://postgres:solo-para-pruebas@localhost:${puerto}/publicador_prueba`;
  Object.assign(process.env, {
    NODE_ENV: 'development', DATABASE_URL: url, DIRECT_URL: url, JWT_SECRET: 'x'.repeat(40),
    WP_URL: '', WP_USER: '', WP_APP_PASSWORD: '', RESEND_API_KEY: '', RESEND_FROM: '', APP_URL: '',
    CF_ACCESS_EQUIPO: '', CF_ACCESS_AUD: '', PORTAL_URL: 'https://suite.test/',
  });
  const m = spawnSync(process.execPath, [path.join(RAIZ, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: RAIZ, env: process.env, encoding: 'utf8' });
  if (m.status !== 0) throw new Error(`migrate deploy falló: ${m.stderr || m.stdout}`);
  return { parar: async () => { await pg.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

module.exports = { levantarBase, RAIZ };
