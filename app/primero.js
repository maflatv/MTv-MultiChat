// Tarjeta «Primero»: quién canjeó antes que nadie la recompensa elegida. Sin nadie, la fuente queda vacía.
/* global MC */
(() => {
  const $ = id => document.getElementById(id);
  const enVista = new URLSearchParams(window.location.search).has('vista');
  let config = null;
  let actual = null;

  // Letra tan grande como quepa: un nombre largo la reduce y, si ni así cabe, se corta con puntos.
  function ajustar() {
    const h = window.innerHeight;
    const columna = window.innerWidth / h <= 2.5;
    let letra = h * (columna ? 0.17 : 0.36);
    const minimo = letra * 0.5;
    const n = $('nombre');
    $('textos').style.fontSize = `${letra}px`;
    while (letra > minimo && n.scrollWidth > n.clientWidth) { letra -= 1; $('textos').style.fontSize = `${letra}px`; }
  }

  function cargarFuente(nombre) {
    if (!MC.FUENTES_GOOGLE.includes(nombre)) return;
    // La Montserrat gruesa no la carga la función común.
    if (nombre !== 'Montserrat') return MC.cargarFuente(nombre);
    if (document.querySelector('link[data-fuente]')) return;
    const l = MC.el('link');
    l.rel = 'stylesheet';
    l.dataset.fuente = nombre;
    l.href = 'https://fonts.googleapis.com/css2?family=Montserrat:wght@900&display=swap';
    l.onload = () => document.fonts.load('900 20px Montserrat').then(ajustar);
    document.head.append(l);
  }

  function dibujar(p) {
    if (!p) return;
    config = p.config;
    actual = p.actual || (enVista ? { nombre: 'LunaPixel' } : null);
    cargarFuente(config.fuente);
    const t = $('tarjeta');
    t.style.setProperty('--acento', config.acento);
    t.style.setProperty('--fondo', config.colorFondo);
    t.style.fontFamily = `"${config.fuente}", "Segoe UI", sans-serif`;
    $('emote').hidden = !config.medio;
    $('corona').hidden = !!config.medio;
    if (config.medio && $('emote').getAttribute('src') !== config.medio) $('emote').src = config.medio;
    if (actual) { $('titulo').textContent = config.texto; $('nombre').textContent = actual.nombre; ajustar(); }
    t.classList.toggle('visible', !!actual);
  }

  window.addEventListener('resize', ajustar);
  document.fonts?.ready.then(ajustar);
  MC.conectar({ inicio: e => dibujar(e.primero), primero: e => dibujar(e.primero) });
})();
