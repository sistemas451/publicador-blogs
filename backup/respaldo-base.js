/**
 * Respaldo nocturno de la base: pg_dump → bucket de Neon Object Storage (+ copia externa opcional).
 *
 * Corre como servicio cron aparte en Railway (backup/Dockerfile, backup/railway.json),
 * porque necesita pg_dump 18 y el servidor de la app no lo tiene. Es el mismo esquema de respaldo del CRM de Myselec. También se puede
 * correr a mano desde una PC con PostgreSQL 18 instalado:
 *   railway run node backup/respaldo-base.js
 *
 * Pasos:
 *   1. pg_dump en formato custom (el mismo que se usó para mudar la base).
 *   2. Control: pg_restore --list tiene que mostrar los datos de todas las tablas.
 *   3. Sube base/AAAA-MM-DD.dump (si corre dos veces el mismo día, pisa esa copia).
 *   4. Retención: últimos 7 días + la última copia de cada una de las últimas 4 semanas
 *      + la última de cada uno de los últimos 12 meses. El resto se borra.
 *   5. Si están las variables COPIA_S3_*, sube el MISMO archivo a un segundo bucket de OTRO proveedor
 *      (Cloudflare R2) y aplica la misma retención. La copia se verifica (tamaño y md5) antes de darla
 *      por buena. Si esa copia falla, el respaldo de Neon igual queda hecho, el estado lo dice y el
 *      proceso termina con error para que se vea en Railway.
 *   6. Deja el resultado en estado/base.json (sirve para controlar desde afuera que el respaldo corrió).
 *
 * Variables: DATABASE_URL, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID,
 * AWS_SECRET_ACCESS_KEY, AWS_REGION, opcional RESPALDO_BUCKET y PG_BIN (carpeta de pg_dump).
 * Todo queda en blogs/base/… y blogs/estado/…: varias apps comparten el bucket y la retención de una nunca toca
 * los archivos de otra.
 * Copia externa (todas juntas, o ninguna): COPIA_S3_ENDPOINT, COPIA_S3_ACCESS_KEY_ID,
 * COPIA_S3_SECRET_ACCESS_KEY, COPIA_S3_BUCKET y opcional COPIA_S3_REGION (default "auto").
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const {
  S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, HeadObjectCommand,
} = require('@aws-sdk/client-s3');

// Carpeta propia dentro del bucket, que es compartido: la raíz es del CRM y cada app tiene la suya. Está fija acá, y no en
// una variable, para que ni un olvido ni una variable mal copiada puedan pisar las copias de otra app.
const CARPETA = 'blogs';
const clave = sub => `${CARPETA}/${sub}`;

const BIN = process.env.PG_BIN ? (n => path.join(process.env.PG_BIN, n)) : (n => n);

const crearCliente = ({ endpoint, region, keyId, secret }) => new S3Client({
  region,
  endpoint,
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: keyId, secretAccessKey: secret },
});

// Cómo se llama el destino en los logs
const nombreDestino = endpoint => {
  try {
    const h = new URL(endpoint).hostname;
    return h.endsWith('r2.cloudflarestorage.com') ? 'Cloudflare R2' : h;
  } catch { return 'copia externa'; }
};

// El bucket de Neon (siempre) y la copia externa (solo si están las cuatro variables COPIA_S3_*)
function destinos(env = process.env) {
  const principal = {
    nombre: 'Neon', bucket: env.RESPALDO_BUCKET || 'respaldos',
    s3: crearCliente({ endpoint: env.AWS_ENDPOINT_URL_S3, region: env.AWS_REGION || 'us-east-1', keyId: env.AWS_ACCESS_KEY_ID, secret: env.AWS_SECRET_ACCESS_KEY }),
  };
  const hay = env.COPIA_S3_ENDPOINT && env.COPIA_S3_ACCESS_KEY_ID && env.COPIA_S3_SECRET_ACCESS_KEY && env.COPIA_S3_BUCKET;
  const externo = hay ? {
    nombre: nombreDestino(env.COPIA_S3_ENDPOINT), bucket: env.COPIA_S3_BUCKET,
    s3: crearCliente({ endpoint: env.COPIA_S3_ENDPOINT, region: env.COPIA_S3_REGION || 'auto', keyId: env.COPIA_S3_ACCESS_KEY_ID, secret: env.COPIA_S3_SECRET_ACCESS_KEY }),
  } : null;
  return { principal, externo };
}

const guardarEstado = (d, estado) => d.s3.send(new PutObjectCommand({
  Bucket: d.bucket, Key: clave('estado/base.json'), Body: JSON.stringify(estado, null, 2), ContentType: 'application/json',
}));

// Fecha en hora Argentina (UTC-3), para que el nombre del archivo sea el día local
const fechaArg = (d = new Date()) => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);

function aConservar(fechas) {
  // fechas: 'AAAA-MM-DD' de más nueva a más vieja
  const quedan = new Set(fechas.slice(0, 7));
  const semana = f => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const semanas = new Set(), meses = new Set();
  for (const f of fechas) {
    if (semanas.size < 4 && !semanas.has(semana(f))) { semanas.add(semana(f)); quedan.add(f); }
    if (meses.size < 12 && !meses.has(f.slice(0, 7))) { meses.add(f.slice(0, 7)); quedan.add(f); }
  }
  return quedan;
}

/**
 * Sube el archivo a base/<nombre> del destino y aplica la retención. Con `verificar` comprueba después de subir
 * que el objeto tenga el mismo tamaño y, si el servidor devuelve el md5 como ETag (subida simple), el mismo md5.
 */
async function subirConRetencion(d, archivo, nombre, { verificar = false } = {}) {
  const cuerpo = fs.readFileSync(archivo);
  await d.s3.send(new PutObjectCommand({ Bucket: d.bucket, Key: clave(`base/${nombre}`), Body: cuerpo, ContentType: 'application/octet-stream' }));
  if (verificar) {
    const h = await d.s3.send(new HeadObjectCommand({ Bucket: d.bucket, Key: clave(`base/${nombre}`) }));
    if (h.ContentLength !== cuerpo.length) throw new Error(`La copia en ${d.nombre} quedó con ${h.ContentLength} bytes y el archivo tiene ${cuerpo.length}`);
    const etag = String(h.ETag || '').replace(/"/g, '');
    const md5 = crypto.createHash('md5').update(cuerpo).digest('hex');
    if (/^[0-9a-f]{32}$/.test(etag) && etag !== md5) throw new Error(`La copia en ${d.nombre} no coincide con el archivo (md5 distinto)`);
  }

  // Retención
  const r = await d.s3.send(new ListObjectsV2Command({ Bucket: d.bucket, Prefix: clave('base/') }));
  const fechas = (r.Contents || []).map(o => o.Key.slice(clave('').length).match(/^base\/(\d{4}-\d{2}-\d{2})\.dump$/)?.[1]).filter(Boolean).sort().reverse();
  const quedan = aConservar(fechas);
  const borrar = fechas.filter(f => !quedan.has(f));
  if (borrar.length) await d.s3.send(new DeleteObjectsCommand({ Bucket: d.bucket, Delete: { Objects: borrar.map(f => ({ Key: clave(`base/${f}.dump`) })) } }));
  return { copiasGuardadas: quedan.size, borradas: borrar };
}

async function main() {
  if (process.env.RESPALDO_PREFIJO && process.env.RESPALDO_PREFIJO.trim() !== CARPETA) throw new Error(`Estas variables son de otra app (RESPALDO_PREFIJO no es "${CARPETA}"): no se respalda nada.`);
  const t0 = Date.now();
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL');
  const { principal, externo } = destinos();

  // Conexión directa (sin el pooler): pg_dump necesita una sesión propia
  const url = new URL(process.env.DATABASE_URL);
  url.hostname = url.hostname.replace('-pooler', '');

  const archivo = path.join(os.tmpdir(), `respaldo-${Date.now()}.dump`);
  const dump = spawnSync(BIN('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', '--file', archivo, '--dbname', url.toString()], { encoding: 'utf8' });
  if (dump.status !== 0) throw new Error(`pg_dump falló: ${(dump.stderr || dump.error?.message || '').replaceAll(url.password, '***').slice(0, 500)}`);

  // Control: que el archivo se pueda leer y traiga los datos de todas las tablas
  const lista = spawnSync(BIN('pg_restore'), ['--list', archivo], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (lista.status !== 0) throw new Error(`El respaldo no se puede leer: ${(lista.stderr || '').slice(0, 300)}`);
  const conDatos = (lista.stdout.match(/ TABLE DATA public /g) || []).length;
  const definidas = (lista.stdout.match(/ TABLE public /g) || []).length;
  if (!definidas || conDatos !== definidas) throw new Error(`Respaldo incompleto: ${conDatos} tablas con datos de ${definidas}`);

  const bytes = fs.statSync(archivo).size;
  const nombre = `${fechaArg()}.dump`;
  const { copiasGuardadas, borradas } = await subirConRetencion(principal, archivo, nombre);

  // Segunda copia, en otro proveedor. Un fallo acá no deshace el respaldo de Neon (ya está hecho).
  let copiaExterna = null;
  if (externo) {
    try {
      const x = await subirConRetencion(externo, archivo, nombre, { verificar: true });
      copiaExterna = { ok: true, destino: externo.nombre, archivo: nombre, bytes, ...x };
    } catch (e) {
      copiaExterna = { ok: false, destino: externo.nombre, error: String(e.message).slice(0, 300) };
    }
  }
  fs.unlinkSync(archivo);

  const estado = {
    fecha: new Date().toISOString(), ok: true, archivo: nombre, bytes, tablas: definidas,
    copiasGuardadas, borradas, segundos: Math.round((Date.now() - t0) / 1000),
    ...(copiaExterna ? { copiaExterna } : {}),
  };
  await guardarEstado(principal, estado);
  if (externo) await guardarEstado(externo, estado).catch(() => {});
  console.log(`💾 Respaldo de la base OK: ${nombre} · ${Math.round(bytes / 1024)} KB · ${definidas} tablas · ${copiasGuardadas} copias guardadas${borradas.length ? ` · borradas: ${borradas.join(', ')}` : ''}`);
  if (copiaExterna?.ok) console.log(`💾 Copia externa en ${copiaExterna.destino} OK y verificada · ${copiaExterna.copiasGuardadas} copias guardadas${copiaExterna.borradas.length ? ` · borradas: ${copiaExterna.borradas.join(', ')}` : ''}`);
  if (copiaExterna && !copiaExterna.ok) {
    console.error(`❌ La copia externa en ${copiaExterna.destino} FALLÓ: ${copiaExterna.error}`);
    process.exitCode = 1;     // el de Neon quedó hecho, pero que se vea en Railway
  }
}

if (require.main === module) {
  main().catch(async e => {
    console.error('❌ Respaldo de la base FALLÓ:', e.message);
    try { await guardarEstado(destinos().principal, { fecha: new Date().toISOString(), ok: false, error: e.message }); } catch { /* sin bucket no hay dónde dejar el estado */ }
    process.exit(1);
  });
} else {
  module.exports = { aConservar, subirConRetencion, destinos, nombreDestino, fechaArg, main, clave };    // para las pruebas
}
