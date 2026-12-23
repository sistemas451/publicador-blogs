// Corre todas las pruebas contra una base descartable. Uso: npm test
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { levantarBase, RAIZ } = require('./base-descartable');

(async () => {
  const base = await levantarBase(54361);
  const archivos = fs.readdirSync(path.join(RAIZ, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('test', f));
  const p = spawn(process.execPath, ['--test', ...archivos], { cwd: RAIZ, env: process.env, stdio: 'inherit' });
  const codigo = await new Promise((ok) => p.on('exit', ok));
  await base.parar();
  process.exit(codigo ?? 1);
})().catch((e) => { console.error('No se pudieron correr las pruebas:', e.message); process.exit(1); });
