const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');
const { config } = require('./config');
const { cabeceras, corsLimitado, origenPropio, limiteAuth, exigirPase } = require('./middleware/seguridad');
const { crearCloudflare } = require('./services/cloudflare');

// `limiteIntentos` y `cloudflare` solo se cambian en las pruebas.
function createApp({ limiteIntentos = 15, cloudflare = crearCloudflare({ cfg: config }) } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1); // detrás del proxy de Railway: IP real para el límite de intentos

  app.use(cabeceras());
  app.use(corsLimitado());
  app.use('/api/health', require('./routes/health'));
  // Detrás de Cloudflare Access, de acá en adelante todo exige el pase. La salud queda afuera porque la consulta
  // Railway directo, sin pasar por Cloudflare.
  if (cloudflare.activo()) app.use(exigirPase(cloudflare));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', origenPropio);

  app.use('/api/auth', limiteAuth(limiteIntentos), require('./routes/auth'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/authors', require('./routes/authors'));
  app.use('/api/guardados', require('./routes/guardados'));
  app.use('/api', require('./routes/drafts'));

  app.use('/api', (req, res) => res.status(404).json({ error: 'No existe.' }));

  // Pantallas en HTML plano (public/). La página no se guarda en el navegador: así, si la sesión de Cloudflare venció,
  // al abrir la app Cloudflare vuelve a pedir la cuenta en vez de mostrarse una copia vieja que no anda.
  const carpeta = path.join(__dirname, '..', 'public');
  const sinCopia = (res, archivo) => { if (archivo.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); };
  app.use(express.static(carpeta, { maxAge: config.isProd ? '1h' : 0, setHeaders: sinCopia }));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(carpeta, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));

  // Manejo de errores: nunca devuelve el detalle interno.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('Error:', err.message);
    const cliente = err.status && err.status < 500;
    res.status(cliente ? err.status : 500).json({ error: cliente ? err.message : 'Error interno.' });
  });
  return app;
}

module.exports = { createApp };
