// Validación de imágenes (por su contenido real, no por el nombre) y limpieza del HTML del blog.
const sanitizeHtml = require('sanitize-html');

class Invalido extends Error {
  constructor(mensaje) { super(mensaje); this.status = 400; }
}

// Tipo real de la imagen por sus primeros bytes. Solo JPG, PNG y WebP.
function tipoDeImagen(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

const ETIQUETAS = ['div', 'p', 'br', 'h2', 'h3', 'h4', 'strong', 'em', 'u', 's', 'ul', 'ol', 'li', 'a', 'blockquote', 'img', 'hr',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption'];

// Sin `urls`: deja las imágenes como marcador (data-imagen="N"); las que no tienen un marcador válido se sacan.
// Con `urls`: reemplaza cada marcador por la dirección de la imagen ya subida a WordPress.
function limpiar(html, urls) {
  return aParrafos(sanitizeHtml(String(html || ''), {
    allowedTags: ETIQUETAS,
    allowedAttributes: {
      div: ['data-carrusel', 'class'],
      a: ['href', 'target', 'rel'],
      img: ['src', 'data-imagen', 'alt'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https'] },
    allowProtocolRelative: false,
    transformTags: {
      h1: 'h2',
      // El editor del navegador convierte cada línea pegada en un <div>: pasa a ser un párrafo. La excepción es el
      // carrusel (<div data-carrusel>): queda como bloque; al publicar lleva la clase que usa la plantilla.
      div: (tag, a) => (a['data-carrusel'] !== undefined
        ? { tagName: 'div', attribs: urls ? { class: 'publicador-carrusel' } : { 'data-carrusel': '1' } }
        : { tagName: 'p', attribs: {} }),
      b: 'strong',
      i: 'em',
      // Un enlace sin dirección válida (por ejemplo javascript:) deja solo el texto.
      a: (tag, a) => (/^\s*(https?:|mailto:|tel:)/i.test(a.href || '')
        ? { tagName: 'a', attribs: { href: a.href, target: '_blank', rel: 'noopener noreferrer' } }
        : { tagName: 'span', attribs: {} }),
      img: (tag, a) => {
        const n = /^\d{1,2}$/.test(a['data-imagen'] || '') ? a['data-imagen'] : null;
        if (n === null) return { tagName: 'img', attribs: {} };
        const alt = (a.alt || '').slice(0, 200);
        return urls ? { tagName: 'img', attribs: { ...(urls[n] ? { src: urls[n] } : {}), alt } } : { tagName: 'img', attribs: { 'data-imagen': n, alt } };
      },
    },
    exclusiveFilter: (f) =>
      (f.tag === 'img' && !(urls ? f.attribs.src : f.attribs['data-imagen'])) ||
      // párrafos vacíos (las líneas en blanco del texto pegado), salvo que tengan una imagen
      // (el carrusel no: sus imágenes están un nivel más adentro, en <figure>; si queda vacío se saca abajo)
      ((f.tag === 'p' || (f.tag === 'div' && !f.attribs['data-carrusel'] && !f.attribs.class)) && f.text.replace(/&nbsp;|\s/g, '') === '' && !f.mediaChildren.length),
  })).replace(/<div (?:data-carrusel="1"|class="publicador-carrusel")>(?:<figure><\/figure>|\s)*<\/div>/g, '');
}

// Texto pegado con un salto de línea por renglón llega como UN párrafo con <br>: cada renglón pasa a ser un párrafo.
function aParrafos(html) {
  return html.replace(/<p>([\s\S]*?)<\/p>/g, (m, dentro) => (/<br\s*\/?>/.test(dentro)
    ? dentro.split(/<br\s*\/?>/).map((s) => s.trim()).filter(Boolean).map((s) => `<p>${s}</p>`).join('')
    : m));
}

const indicesUsados = (htmlLimpio) => [...new Set([...htmlLimpio.matchAll(/data-imagen="(\d+)"/g)].map((m) => Number(m[1])))];

const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// ¿Queda algún texto visible? (para rechazar un blog vacío)
const hayTexto = (html) => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;|\s/g, '').length > 0;

// Línea del autor al principio del blog: "Por Nombre · Cargo" (el nombre es un enlace si se cargó uno válido).
function lineaDeAutor(a) {
  // Bloque del autor, con las mismas medidas que los blogs publicados a mano en la web (medidas el 12-nov-2026):
  // foto de 96 px, nombre de 28 px (peso 600) y cargo de 16 px gris #7a7a7a, alineados arriba y 10 px más abajo
  // que el borde de la foto. Ocupa siempre lo mismo (96 de alto y 60 abajo): la plantilla
  // "Blog publicador" pone los botones de compartir a la derecha y la fecha debajo, y para eso necesita saber
  // dónde termina. Solo <div> y <span>: con <p> el formateador de WordPress (wpautop) agrega un párrafo vacío.
  const enlace = /^\s*https?:\/\//i.test(a.linkUrl || '')
    ? `<a href="${escapar(a.linkUrl.trim())}" target="_blank" rel="noopener noreferrer" style="color:#c2185b">[Linkedin]</a>` : '';
  const cargo = a.role || enlace
    ? `<span style="display:block;font-size:16px;line-height:24px;font-weight:400;color:#7a7a7a">${escapar(a.role || '')}${a.role && enlace ? ' – ' : ''}${enlace}</span>` : '';
  const foto = /^https?:\/\//i.test(a.photoUrl || '')
    ? `<div style="flex:none;line-height:0"><img src="${escapar(a.photoUrl)}" alt="${escapar(a.name)}" width="96" height="96" style="width:96px;height:96px;border-radius:50%;object-fit:cover;margin:0"></div>` : '';
  return `<div class="publicador-autor" style="display:flex;align-items:flex-start;gap:20px;min-height:96px;margin:0 0 60px">${foto}<div style="padding-top:10px"><strong style="display:block;font-size:28px;line-height:28px;font-weight:600;color:#000">${escapar(a.name)}</strong>${cargo}</div></div>`;
}

// Resumen de la tarjeta del Blog, con el mismo formato que los blogs viejos: "BLOG {título} {autor} {cargo} –
// [Linkedin]" y a continuación el principio del texto, hasta 25 palabras (el largo que usa la web). Un resumen
// puesto a mano no se recorta solo, por eso se corta acá.
function extractoDelBlog({ titulo, autor, htmlLimpio, palabras = 25 }) {
  const texto = sanitizeHtml(htmlLimpio || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
  const encabezado = ['BLOG', titulo, autor && autor.name, autor && autor.role,
    autor && /^\s*https?:\/\//i.test(autor.linkUrl || '') ? (autor.role ? '– [Linkedin]' : '[Linkedin]') : ''];
  return [...encabezado.filter(Boolean).join(' ').split(/\s+/), ...texto.split(/\s+/)].filter(Boolean).slice(0, palabras).join(' ');
}

module.exports = { extractoDelBlog, Invalido, tipoDeImagen, limpiar, indicesUsados, escapar, hayTexto, lineaDeAutor };
