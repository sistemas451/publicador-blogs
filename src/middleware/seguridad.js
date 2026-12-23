const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { config } = require('../config');

// Cabeceras de seguridad con política de contenido (CSP) explícita.
function cabeceras() {
  const origenWp = config.wp.url ? [new URL(config.wp.url).origin] : [];
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"], // React usa style="..." en elementos
        imgSrc: ["'self'", 'data:', 'blob:', ...origenWp],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
  });
}

// CORS: solo el origen de la propia aplicación.
const corsLimitado = () => cors({ origin: config.origenesPermitidos, credentials: true });

// Defensa extra contra pedidos disparados desde otro sitio: si un pedido que modifica datos
// trae un Origin y no es el de la aplicación, se rechaza (la cookie ya es SameSite=Strict).
function origenPropio(req, res, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origen = req.get('origin');
    if (origen && !config.origenesPermitidos.includes(origen)) return res.status(403).json({ error: 'Origen no permitido.' });
  }
  next();
}

// Con Cloudflare Access prendido, ningún pedido pasa sin el pase. Eso cierra la dirección de Railway
// (*.up.railway.app), que no pasa por Cloudflare y por lo tanto no lo trae.
const exigirPase = (cloudflare) => async (req, res, next) => {
  let r;
  try { r = await cloudflare.verificar(req.get('cf-access-jwt-assertion')); } catch (e) {
    console.error('Pase de Cloudflare:', e.code || e.name);
    r = { motivo: 'error_al_verificar' };
  }
  if (!r.email) {
    if (r.motivo !== 'pase_ausente') console.warn(`Pase de Cloudflare rechazado: ${r.motivo}`);
    return res.status(403).type('text/plain').send('Acceso no permitido. Ingresá desde la dirección de la empresa.');
  }
  req.pase = { email: r.email };
  next();
};

// Autenticación: por defecto 15 intentos por IP cada 15 minutos. Con el pase de Cloudflare no hay contraseña que
// adivinar (solo se consulta quién es), así que no se cuenta.
function limiteAuth(limite = 15) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: limite,
    skip: (req) => Boolean(req.pase),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiados intentos. Probá de nuevo en unos minutos.' },
  });
}

module.exports = { cabeceras, corsLimitado, origenPropio, limiteAuth, exigirPase };
