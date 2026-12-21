// Alertas de TikTok para escenas verticales: seguidores, «me gusta» cada N, compartidos, regalos y Super Fan.
// Una a la vez y en cola. Las tarjetas pequeñas ocupan poco; las de regalos grandes y Super Fan, la fuente entera.
(() => {
  const escena = document.getElementById('escena');
  const { el } = MC;
  const enVista = new URLSearchParams(window.location.search).has('vista');
  const MAX_COLA = 30;
  const MAX_GRUPO_REGALO = 60_000;   // mismo regalo de la misma persona mientras espera: se suma
  const REPETIR_COMPARTIDO = 60_000; // compartir varias veces seguidas cuenta como una alerta

  let op = null;
  const cola = [];
  let actual = null;       // { a, nodo, fin }
  let nivelLikes = null;   // cuántos tramos de «me gusta» van ya avisados
  const compartidos = new Map();

  // El texto se monta aquí en el idioma de la app: lleva el nombre del espectador dentro de la frase.
  const n = v => Number(v).toLocaleString(MC.idioma === 'en' ? 'en' : 'es', { useGrouping: 'always' });
  const TEXTOS = {
    es: {
      varios: (nombre, mas) => (mas ? `${nombre} y ${n(mas)} más` : nombre),
      sigueSub: mas => (mas ? 'ahora te siguen' : 'ahora te sigue'),
      comparteSub: mas => (mas ? 'compartieron el LIVE' : 'compartió el LIVE'),
      likes: v => `¡${n(v)} me gusta!`, likesSub: 'Gracias por el apoyo',
      regalo: (nombre, g) => `${nombre} envió ${g}`, diamantes: v => `${n(v)} ${v === 1 ? 'diamante' : 'diamantes'}`,
      superfan: nombre => `¡${nombre} es Super Fan!`, superfanSub: m => (m > 1 ? `Lleva ${m} meses` : 'Gracias por suscribirte'),
    },
    en: {
      varios: (nombre, mas) => (mas ? `${nombre} and ${n(mas)} more` : nombre),
      sigueSub: () => 'now following you',
      comparteSub: () => 'shared the LIVE',
      likes: v => `${n(v)} likes!`, likesSub: 'Thanks for the support',
      regalo: (nombre, g) => `${nombre} sent ${g}`, diamantes: v => `${n(v)} ${v === 1 ? 'diamond' : 'diamonds'}`,
      superfan: nombre => `${nombre} is a Super Fan!`, superfanSub: m => (m > 1 ? `${m} months in a row` : 'Thanks for subscribing'),
    },
  };

  // ---------- Qué entra en la cola ----------
  const tamano = d => (d >= op.regaloGrande ? 'grande' : d >= op.regaloMediano ? 'mediano' : 'pequeno');
  const esGrande = a => a.clave === 'grande' || a.clave === 'superfan';

  function encolar(a) {
    if (!op) return;
    if (cola.length >= MAX_COLA) {
      // Llena: lo grande siempre entra; se cae lo pequeño más antiguo.
      const i = cola.findIndex(x => !esGrande(x));
      if (i < 0 || !esGrande(a)) return;
      cola.splice(i, 1);
    }
    // Lo grande pasa delante de lo pequeño, sin adelantar a otro grande.
    const i = esGrande(a) ? cola.findIndex(x => !esGrande(x)) : -1;
    if (i >= 0) cola.splice(i, 0, a); else cola.push(a);
    siguiente();
  }

  // Seguidores y compartidos que llegan juntos: una sola alerta («Ana y 3 más»).
  function agrupar(clave, autor, id) {
    const previa = cola.find(x => x.clave === clave);
    if (previa) { previa.mas++; return; }
    encolar({ clave, nombre: autor?.nombre || '', avatar: autor?.avatar || null, mas: 0, ids: [id] });
  }

  function recibir(m) {
    if (!op || m.plataforma !== 'tiktok') return;
    const base = { nombre: m.autor.nombre, avatar: m.autor.avatar, ids: [m.id] };
    if (m.tipo === 'follow' && op.tipos.follow) agrupar('follow', m.autor, m.id);
    else if (m.tipo === 'suscripcion' && op.tipos.superfan) encolar({ ...base, clave: 'superfan', meses: m.cantidad || 1 });
    else if (m.tipo === 'donacion' && m.regalo && op.tipos.regalo) {
      const { id, nombre, cantidad, diamantes } = m.regalo;
      const quien = m.autor.id || m.autor.nombre;
      const previa = cola.find(x => x.regalo?.id === id && x.quien === quien && Date.now() - x.fecha < MAX_GRUPO_REGALO);
      if (previa) {
        previa.regalo.cantidad += cantidad;
        previa.regalo.diamantes += diamantes;
        previa.ids.push(m.id);
        const clave = tamano(previa.regalo.diamantes);
        if (clave === previa.clave) return;
        // Al sumar ha cambiado de tamaño: se vuelve a colocar donde le toca.
        cola.splice(cola.indexOf(previa), 1);
        encolar({ ...previa, clave });
        return;
      }
      encolar({ ...base, clave: tamano(diamantes), quien, fecha: Date.now(), regalo: { id, nombre, cantidad, diamantes }, imagen: m.imagen });
    }
  }

  function social(e) {
    if (!op || e.plataforma !== 'tiktok') return;
    if (e.tipo === 'compartido' && op.tipos.compartido) {
      const quien = e.autor?.id || e.autor?.nombre || '';
      const ahora = Date.now();
      if (!e.prueba && ahora - (compartidos.get(quien) || 0) < REPETIR_COMPARTIDO) return;
      if (compartidos.size > 500) compartidos.clear();
      compartidos.set(quien, ahora);
      agrupar('compartido', e.autor, null);
    } else if (e.tipo === 'likes') {
      const cada = Math.max(1, op.cadaLikes || 1000);
      if (e.prueba) { if (op.tipos.likes) encolar({ clave: 'likes', valor: cada, ids: [] }); return; }
      if (!e.total) return;
      const nivel = Math.floor(e.total / cada);
      // El primer dato solo marca por dónde va el directo; si el total baja, ha empezado otro.
      const antes = nivelLikes;
      nivelLikes = nivel;
      if (antes == null || nivel <= antes || !op.tipos.likes) return;
      const previa = cola.find(x => x.clave === 'likes');
      if (previa) previa.valor = nivel * cada; else encolar({ clave: 'likes', valor: nivel * cada, ids: [] });
    }
  }

  // ---------- Dibujo ----------
  const imagenValida = u => typeof u === 'string' && /^(https:\/\/|\/medios\/|\/iconos\/)/.test(u);
  function medio(url, clase) {
    const video = /\.(mp4|webm)$/i.test(url);
    const o = el(video ? 'video' : 'img', clase);
    if (video) { o.autoplay = true; o.loop = true; o.muted = true; o.playsInline = true; }
    o.src = url;
    o.onerror = () => o.remove();
    return o;
  }

  function textos(a) {
    const T = TEXTOS[MC.idioma === 'en' ? 'en' : 'es'];
    if (a.clave === 'follow') return [T.varios(a.nombre, a.mas), T.sigueSub(a.mas)];
    if (a.clave === 'compartido') return [T.varios(a.nombre, a.mas), T.comparteSub(a.mas)];
    if (a.clave === 'likes') return [T.likes(a.valor), T.likesSub];
    if (a.clave === 'superfan') return [T.superfan(a.nombre), T.superfanSub(a.meses)];
    const g = a.regalo;
    return [T.regalo(a.nombre, g.cantidad > 1 ? `${g.nombre} ×${n(g.cantidad)}` : g.nombre), T.diamantes(g.diamantes)];
  }

  function dibujar(a) {
    const [titulo, sub] = textos(a);
    const nodo = el('div', `al no-traducir ${a.clave}${esGrande(a) ? ' grande' : ''}`);
    const propia = imagenValida(op.medios?.[a.clave]) ? op.medios[a.clave] : null;
    const deRegalo = imagenValida(a.imagen) ? a.imagen : null;
    if (propia || deRegalo) nodo.append(medio(propia || deRegalo, 'img'));
    else if (imagenValida(a.avatar)) nodo.append(medio(a.avatar, 'img redonda'));
    const txt = el('div', 'txt');
    txt.append(el('b', '', titulo), el('span', '', sub));
    nodo.append(txt);
    // Con imagen propia, el regalo se ve al otro lado.
    if (propia && deRegalo) nodo.append(medio(deRegalo, 'regalo'));
    return nodo;
  }

  function aplicar(o) {
    op = o;
    const s = document.documentElement.style;
    s.setProperty('--u', `${Math.min(window.innerWidth / 960, window.innerHeight / 294) * (o.escala || 1)}px`);
    s.setProperty('--acento', o.acento);
    s.setProperty('--acento-grande', o.acentoGrande);
    document.body.style.fontFamily = `"${String(o.fuente || 'Segoe UI').replace(/["\\]/g, '')}", "Segoe UI", sans-serif`;
    document.body.classList.toggle('arriba', o.alinear === 'arriba');
    MC.cargarFuente(o.fuente);
  }
  window.addEventListener('resize', () => { if (op) aplicar(op); });

  function siguiente() {
    if (actual || !op) return;
    const a = cola.shift();
    if (!a) return;
    const nodo = dibujar(a);
    escena.replaceChildren(nodo);
    if (!enVista) sonar(op.sonidos?.[a.clave], op.volumen);
    // Con cola larga, lo pequeño pasa más deprisa.
    const s = esGrande(a) ? op.duracionGrande : cola.length >= 5 ? Math.max(2, op.duracion / 2) : op.duracion;
    actual = { a, nodo, fin: setTimeout(terminar, s * 1000) };
  }
  function terminar() {
    if (!actual || actual.saliendo) return;
    clearTimeout(actual.fin);
    actual.saliendo = true;
    const { nodo } = actual;
    nodo.classList.add('saliendo');
    setTimeout(() => { nodo.remove(); actual = null; siguiente(); if (enVista && !actual) muestra(); }, 400);
  }

  // Sonidos generados o archivos: los mismos que en /alertas.
  let audio = null;
  function sonar(tipo, volumen) {
    if (!tipo || tipo === 'ninguno' || !volumen) return;
    if (/^\/(sonidos|medios)\/[^/]+$/.test(tipo)) {
      const a = new Audio(tipo);
      a.volume = Math.min(Math.max(volumen, 0), 1);
      a.play().catch(() => { /* el navegador puede bloquearlo sin interacción; en OBS suena */ });
      return;
    }
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime + 0.02;
      const notas = { campana: [[880, 0], [1320, 0.12], [1760, 0.24]], moneda: [[988, 0], [1319, 0.08]], suave: [[523, 0], [659, 0.15], [784, 0.3]] }[tipo] || [];
      for (const [f, d] of notas) {
        const osc = audio.createOscillator();
        const g = audio.createGain();
        osc.type = tipo === 'moneda' ? 'square' : 'sine';
        osc.frequency.value = f;
        g.gain.setValueAtTime(0, t0 + d);
        g.gain.linearRampToValueAtTime(volumen * (tipo === 'moneda' ? 0.12 : 0.3), t0 + d + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + (tipo === 'suave' ? 0.9 : 0.5));
        osc.connect(g).connect(audio.destination);
        osc.start(t0 + d);
        osc.stop(t0 + d + 1);
      }
    } catch { /* sin audio */ }
  }

  // Vista previa del dock: un ejemplo de cada alerta activa, uno detrás de otro.
  let turno = 0;
  function muestra() {
    const en = MC.idioma === 'en';
    const regalo = (id, nombre, cantidad, diamantes) => ({ clave: tamano(diamantes), regalo: { id, nombre, cantidad, diamantes } });
    const activas = [
      { clave: 'follow', nombre: 'LunaPixel', mas: 0 },
      regalo('5655', en ? 'Rose' : 'Rosa', 10, 10),
      { clave: 'superfan', nombre: 'Kiwi', meses: 1 },
      { clave: 'likes', valor: op.cadaLikes * 3 },
      regalo('11046', en ? 'Galaxy' : 'Galaxia', 1, 1000),
      { clave: 'compartido', nombre: 'DonPepe', mas: 0 },
    ].filter(e => op.tipos[e.regalo ? 'regalo' : e.clave]);
    if (activas.length) encolar({ nombre: 'Sakura', ids: [], ...activas[turno++ % activas.length] });
  }

  MC.conectar({
    inicio(e) { if (e.alertasTiktok) aplicar(e.alertasTiktok); if (enVista && !actual) muestra(); },
    alertasTiktok(e) {
      aplicar(e.alertasTiktok);
      if (!enVista) return;
      if (!actual) { muestra(); return; }
      const nodo = dibujar(actual.a);
      actual.nodo.replaceWith(nodo);
      actual.nodo = nodo;
    },
    mensaje(e) { recibir(e.m); },
    social,
    // Mensajes borrados por moderación: fuera de la cola y, si se está viendo, fuera de pantalla.
    borrar(e) {
      const ids = new Set(e.ids);
      for (let i = cola.length - 1; i >= 0; i--) if (cola[i].ids.some(x => ids.has(x))) cola.splice(i, 1);
      if (actual?.a.ids.some(x => ids.has(x))) terminar();
    },
  });
})();
