// Pase de Cloudflare Access. Cuando la app está detrás de Cloudflare, cada pedido que llega
// trae el encabezado Cf-Access-Jwt-Assertion: un JWT firmado por Cloudflare que dice quién es
// la persona (ya identificada con Google) y para qué app vale. Acá se comprueba todo:
// firma con las claves públicas del equipo, algoritmo, emisor, app (aud) y vencimiento.
// Si algo no cierra, el pedido no pasa. Sin dependencias externas: alcanza con node:crypto.
const crypto = require('crypto');

const TOLERANCIA_S = 60;            // diferencia de reloj aceptada entre Cloudflare y el servidor
const CLAVES_VIGENCIA_MS = 60 * 60e3; // las claves públicas se vuelven a pedir cada hora
const REINTENTO_MIN_MS = 60e3;      // y como mucho una vez por minuto (no se puede forzar desde afuera)

function crearCloudflare({ cfg, buscarClaves } = {}) {
  const { equipo, aud } = cfg.cloudflare;
  const activo = () => Boolean(equipo && aud);

  const traer = buscarClaves || (async () => {
    const r = await fetch(`${equipo}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`certs ${r.status}`);
    return (await r.json()).keys || [];
  });

  let claves = new Map();
  let traidas = 0;
  let intentado = 0;
  let enCurso = null;

  function cargar() {
    if (!enCurso) {
      enCurso = traer().then(lista => {
        const nuevas = new Map();
        for (const k of lista) {
          if (k && k.kty === 'RSA' && k.kid) nuevas.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
        }
        if (!nuevas.size) throw new Error('sin claves');
        claves = nuevas;
        traidas = Date.now();
      }).finally(() => { enCurso = null; });
    }
    return enCurso;
  }

  async function clave(kid) {
    if (enCurso) await enCurso.catch(() => {});
    const ahora = Date.now();
    const vencidas = ahora - traidas > CLAVES_VIGENCIA_MS;
    if ((vencidas || !claves.has(kid)) && ahora - intentado > REINTENTO_MIN_MS) {
      intentado = ahora;
      // Si Cloudflare no responde se siguen usando las claves que ya había; si no hay ninguna, nadie pasa.
      try { await cargar(); } catch (e) { console.error('claves de cloudflare:', e.code || e.name || e.message); }
    }
    return claves.get(kid) || null;
  }

  const leerParte = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

  // Devuelve { email } si el pase es válido, o { motivo } si no.
  async function verificar(token) {
    if (!activo()) return { motivo: 'cloudflare_inactivo' };
    if (!token) return { motivo: 'pase_ausente' };
    const partes = String(token).split('.');
    if (token.length > 8192 || partes.length !== 3) return { motivo: 'pase_malformado' };

    let cabecera, datos;
    try { cabecera = leerParte(partes[0]); datos = leerParte(partes[1]); } catch { return { motivo: 'pase_malformado' }; }
    // Solo RS256: se descartan "none" y cualquier algoritmo que no sea el que usa Cloudflare.
    if (cabecera.alg !== 'RS256' || typeof cabecera.kid !== 'string') return { motivo: 'pase_algoritmo' };

    const publica = await clave(cabecera.kid);
    if (!publica) return { motivo: 'pase_clave_desconocida' };
    const firmado = Buffer.from(`${partes[0]}.${partes[1]}`);
    if (!crypto.verify('RSA-SHA256', firmado, publica, Buffer.from(partes[2], 'base64url'))) return { motivo: 'pase_firma_invalida' };

    if (datos.iss !== equipo) return { motivo: 'pase_emisor' };
    const destinos = Array.isArray(datos.aud) ? datos.aud : [datos.aud];
    if (!destinos.includes(aud)) return { motivo: 'pase_de_otra_app' };
    const ahora = Math.floor(Date.now() / 1000);
    if (typeof datos.exp !== 'number' || datos.exp + TOLERANCIA_S < ahora) return { motivo: 'pase_vencido' };
    if (typeof datos.nbf === 'number' && datos.nbf - TOLERANCIA_S > ahora) return { motivo: 'pase_todavia_no_vale' };

    // Los pases de servicio (máquina a máquina) no traen mail: acá solo entran personas.
    const email = String(datos.email || '').trim().toLowerCase();
    if (!email) return { motivo: 'pase_sin_mail' };
    return { email };
  }

  return { activo, verificar };
}

module.exports = { crearCloudflare };
