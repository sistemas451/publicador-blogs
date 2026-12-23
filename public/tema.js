'use strict';
// Diseño de la pantalla: A (Franja, por defecto), B (Riel) o C (Ficha). Se carga en el <head> para marcar
// <html data-dir> antes de dibujar, así no parpadea. Cada persona lo elige con el selector "A B C" de arriba
// y queda guardado en su navegador. Si el navegador no deja guardar, queda el A.
// Es el único lugar que cambia el diseño: cualquier <button data-dir="a|b|c"> de la página lo usa.
// Las pantallas que se vuelven a dibujar pueden llamar a Diseno.marcar() para actualizar el selector.
// Original: diseno-myselec/marca-apps/tema.js (es el mismo en todas las apps).
(function () {
  var raiz = document.documentElement;
  var VALIDOS = ['a', 'b', 'c'];
  var CLAVE = 'diseno';
  var dir = 'a';
  var pedido = (location.search.match(/[?&]diseno=([abc])\b/) || [])[1]; // ?diseno=b lo elige y lo deja guardado
  try {
    if (pedido) localStorage.setItem(CLAVE, pedido);
    var guardado = localStorage.getItem(CLAVE);
    if (VALIDOS.indexOf(guardado) >= 0) dir = guardado;
    localStorage.removeItem('tema'); // el selector anterior (aspecto actual/anterior) ya no existe
    localStorage.removeItem('aspecto');
  } catch (e) { /* sin almacenamiento: queda el de por defecto */ }
  raiz.setAttribute('data-dir', dir);

  function marcar() {
    var actual = raiz.getAttribute('data-dir');
    var botones = document.querySelectorAll('button[data-dir]');
    for (var i = 0; i < botones.length; i++) botones[i].setAttribute('aria-pressed', String(botones[i].getAttribute('data-dir') === actual));
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-dir]');
    if (!b || VALIDOS.indexOf(b.getAttribute('data-dir')) < 0) return;
    raiz.setAttribute('data-dir', b.getAttribute('data-dir'));
    try { localStorage.setItem(CLAVE, b.getAttribute('data-dir')); } catch (err) { /* vale hasta recargar */ }
    marcar();
  });
  document.addEventListener('DOMContentLoaded', marcar);
  window.Diseno = { actual: function () { return raiz.getAttribute('data-dir'); }, marcar: marcar };
})();
