'use strict';
// Adornos de fin de año. Se apagan solos el 7/1/2027.
// Para sacarlos antes: borrar fiestas.js, fiestas.css y sus dos líneas en el index.html.
(function () {
  const guion = document.currentScript;
  const portal = !!guion && guion.hasAttribute('data-portal');
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const hoy = (local && new URLSearchParams(location.search).get('dia')) ||
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (hoy >= '2027-01-07') return;

  const crear = (clase, html) => {
    const e = document.createElement('div');
    e.className = clase;
    if (html) e.innerHTML = html;
    return e;
  };

  const faltan = Math.round((Date.parse('2027-01-01') - Date.parse(hoy)) / 864e5);
  const bajada = faltan > 1 ? `Faltan ${faltan} días` : faltan === 1 ? '¡Hoy se termina el año!' : '¡Feliz año nuevo!';

  const ARBOL = `<svg viewBox="0 0 60 76" aria-hidden="true">
    <rect x="26" y="62" width="8" height="10" rx="1" fill="#8a5a35"/>
    <path d="M30 8 46 30H38L52 48H42L57 65H3L18 48H8L22 30H14Z" fill="#1f8a4c"/>
    <path d="M30 8 46 30H38L52 48H42L57 65H30Z" fill="#17703d"/>
    <path d="M20 32q10 6 21 0M14 50q16 8 32 0" fill="none" stroke="#f6d365" stroke-width="1.6"/>
    <g class="fiestas-foquitos"><circle cx="25" cy="25" r="2.4" fill="#ff5a4f"/><circle cx="35" cy="27" r="2.4" fill="#ffd23f"/><circle cx="21" cy="42" r="2.6" fill="#4fc3ff"/><circle cx="32" cy="43" r="2.6" fill="#ff5a4f"/><circle cx="41" cy="45" r="2.6" fill="#ffd23f"/><circle cx="14" cy="60" r="2.8" fill="#ffd23f"/><circle cx="26" cy="59" r="2.8" fill="#ff7ac6"/><circle cx="37" cy="60" r="2.8" fill="#4fc3ff"/><circle cx="48" cy="60" r="2.8" fill="#ff5a4f"/></g>
    <path class="fiestas-estrella" d="m30 1 2.3 4.7 5.2.7-3.8 3.6 1 5.1L30 12.6l-4.7 2.5 1-5.1-3.8-3.6 5.2-.7Z" fill="#ffd23f"/>
  </svg>`;

  function armar() {
    if (document.querySelector('.fiestas-guirnalda')) return;
    const guirnalda = crear('fiestas-guirnalda' + (portal ? ' fiestas-grande' : ''));
    guirnalda.setAttribute('aria-hidden', 'true');
    for (let i = Math.ceil(Math.max(screen.width, innerWidth) / 44) + 1; i > 0; i--) guirnalda.append(document.createElement('i'));
    document.body.append(guirnalda);

    if (portal) {
      const nieve = crear('fiestas-nieve', '<i></i>'.repeat(18));
      nieve.setAttribute('aria-hidden', 'true');
      const trineo = crear('fiestas-trineo', '<span>🦌</span><span>🦌</span><span>🛷</span><span>🎅</span>');
      trineo.setAttribute('aria-hidden', 'true');
      document.body.append(nieve, trineo);
    }

    const arbol = crear('fiestas-arbol', ARBOL);
    arbol.setAttribute('aria-hidden', 'true');
    document.body.append(arbol);
    if (portal) {
      const globos = crear('fiestas-globos', `<div><i>2</i><i>0</i><i>2</i><i>7</i></div><span>${bajada}</span>`);
      document.body.append(globos);
      festejo();
    }
  }

  // Solo en el portal y una vez por día: el último cubo gira de 6 a 7, caen papelitos y se va solo.
  // Los cubos copian la imagen de fin de año de Marketing.
  const cubo = (frente, abajo) => `<div class="fiestas-cubo${abajo ? ' fiestas-gira' : ''}"><i>${frente}</i><i>${abajo || ''}</i><i></i><i></i><i></i></div>`;
  function festejo() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try {
      if (localStorage.getItem('fiestas-dia') === hoy) return;
      localStorage.setItem('fiestas-dia', hoy);
    } catch { return; }
    const f = crear('fiestas-festejo', `<div class="fiestas-papelitos">${'<i></i>'.repeat(40)}</div>
      <div class="fiestas-deseos"><img src="/Logo.png" alt=""><p>Nuestros mejores<br>deseos para este</p></div>
      <div class="fiestas-cubos">${['2', '0', '2'].map(n => cubo(n)).join('')}${cubo('6', '7')}</div>
      <div class="fiestas-bajada">${bajada}</div>`);
    f.setAttribute('aria-hidden', 'true');
    document.body.append(f);
    setTimeout(() => f.remove(), 7000);
  }
  if (document.body) armar(); else document.addEventListener('DOMContentLoaded', armar);
})();
