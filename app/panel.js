// Paneles del directo para OBS: una sola página que muestra la vista que pide la URL (?vista=...).
//   eventos | espectadores | chat | regalos | top (chat + regalos) | resumen
//   todo (todas a la vez: en columnas si el panel es ancho) | pestanas (todas, una por pestaña)
// Se puede pedir más de una a la vez separadas por coma: ?vista=eventos,resumen
(() => {
  const $ = id => document.getElementById(id);
  const { el, iconoPlataforma } = MC;
  const ORDEN = ['twitch', 'youtube', 'tiktok', 'kick'];
  const TEXTO_ESTADO = { conectando: 'Conectando…', reconectando: 'Reconectando', esperando: 'Sin directo', revisar: 'Revisar', error: 'Error' };
  const TODAS = ['eventos', 'espectadores', 'top', 'resumen'];
  const DE_TIKTOK = ['resumen', 'historial', 'top', 'espectadores']; // como los paneles de LIVE Studio
  const NOMBRE_PESTANA = { eventos: 'Eventos', espectadores: 'Espectadores', top: 'Tops', resumen: 'Resumen', historial: 'Historial de regalos' };

  const params = new URLSearchParams(location.search);
  const pedidas = (params.get('vista') || 'todo').split(',').map(v => v.trim()).filter(Boolean);
  // ?plataforma=tiktok|twitch|youtube|kick: solo datos de esa plataforma y su aspecto. 'livestudio' = tiktok.
  const ALIAS = { livestudio: 'tiktok', live: 'tiktok' };
  const pedidaPlat = (params.get('plataforma') || '').toLowerCase();
  const plataforma = ['twitch', 'youtube', 'tiktok', 'kick'].includes(ALIAS[pedidaPlat] || pedidaPlat) ? (ALIAS[pedidaPlat] || pedidaPlat) : null;
  const ESTILOS = ['general', 'twitch', 'youtube', 'tiktok', 'kick'];
  const estilo = ESTILOS.includes(params.get('estilo')) ? params.get('estilo') : (plataforma || 'general');
  const todo = pedidas.includes('todo') || (plataforma && !params.get('vista'));
  const modoTodo = pedidas.includes('pestanas'); // pestañas
  let vistaActual = modoTodo ? TODAS[0] : null;

  let sesion = null;
  let conexiones = [];
  // Datos que se dibujan: los de la plataforma pedida, o todos.
  const datos = () => (plataforma && sesion?.plataformas?.[plataforma]) || sesion;
  const activasConexiones = () => conexiones.filter(c => c.estado !== 'parado' && (!plataforma || c.plataforma === plataforma));
  let sesionTwitch = false;
  let configPanel = null;
  let historialVisto = null;
  let eventosVistos = null; // ids ya dibujados, para animar solo los nuevos
  const anteriores = new Map();
  const n = v => Number(v).toLocaleString(MC.idioma === 'en' ? 'en' : 'es');
  const usd = v => `$${Number(v).toLocaleString(MC.idioma === 'en' ? 'en' : 'es', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

  // ---------- Vistas y pestañas ----------
  function aplicarVista() {
    const activas = modoTodo ? [vistaActual] : todo ? (plataforma === 'tiktok' ? DE_TIKTOK : TODAS) : pedidas;
    document.body.className = activas.map(v => `vista-${v}`).join(' ') + (todo ? ' vista-todo' : '') + ` estilo-${estilo}` + (plataforma ? ' con-plataforma' : '');
    $('pestanas').hidden = !modoTodo;
    if (modoTodo) for (const b of $('pestanas').children) b.classList.toggle('activa', b.dataset.vista === vistaActual);
  }
  if (modoTodo) {
    $('pestanas').replaceChildren(...TODAS.map(v => {
      const b = el('button', '', NOMBRE_PESTANA[v]);
      b.type = 'button';
      b.dataset.vista = v;
      b.onclick = () => { vistaActual = v; aplicarVista(); };
      return b;
    }));
  }
  aplicarVista();

  // ---------- Utilidades ----------
  function cifra(nodo, clave, valor) {
    const antes = anteriores.get(clave);
    nodo.textContent = valor == null ? '—' : n(valor);
    nodo.classList.remove('sube', 'baja');
    if (valor != null && antes != null && valor !== antes) {
      void nodo.offsetWidth;
      nodo.classList.add(valor > antes ? 'sube' : 'baja');
    }
    anteriores.set(clave, valor);
  }
  const subs = k => `${k} ${k === 1 ? 'sub' : 'subs'}`;
  const hora = ms => new Date(ms).toLocaleTimeString(MC.idioma === 'en' ? 'en' : 'es', { hour: '2-digit', minute: '2-digit' });
  const duracion = ms => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  };

  // ---------- Eventos ----------
  const TITULO_TIPO = { donacion: 'Donación', suscripcion: 'Suscripción', regalo_subs: 'Subs regalados', raid: 'Raid', follow: 'Follow' };
  function textoEvento(e) {
    if (e.tipo === 'follow') return MC.t('Nuevo seguidor');
    if (e.tipo === 'suscripcion') return e.cantidad > 1 ? `${MC.t('Suscripción')} · ${e.cantidad} ${MC.t('meses')}` : MC.t('Suscripción');
    if (e.tipo === 'regalo_subs') return `${MC.t('Subs regalados')} · ${e.cantidad}`;
    if (e.tipo === 'raid') return `${MC.t('Raid')} · ${n(e.cantidad)} ${MC.t('espectadores').toLowerCase()}`;
    // Donaciones y regalos: el título ya trae el regalo y su valor ("Rose ×19 · 19 monedas").
    return e.titulo || MC.t('Donación');
  }
  function cantidadEvento(e) {
    if (e.tipo === 'donacion' && e.importe) {
      if (e.importe.moneda === 'MONEDAS') return `${n(e.importe.valor)} 🪙`;
      if (e.importe.moneda === 'BITS') return `${n(e.importe.valor)} bits`;
      if (e.importe.usd != null) return usd(e.importe.usd);
    }
    if (e.tipo === 'regalo_subs') return `×${e.cantidad}`;
    if (e.tipo === 'raid') return n(e.cantidad);
    return '';
  }
  function dibujarEventos() {
    const lista = $('eventos');
    const eventos = (datos()?.eventos || []).slice(todo ? -8 : -50); // en el panel completo solo los últimos
    $('eventos-vacio').hidden = eventos.length > 0;
    const primera = eventosVistos === null;
    const vistos = eventosVistos || new Set();
    // column-reverse: el último de la lista se ve arriba.
    lista.replaceChildren(...eventos.map(e => {
      const f = el('div', `evento t-${e.tipo}${!primera && !vistos.has(e.id) ? ' nuevo' : ''}`);
      const que = el('span', 'ev-que', textoEvento(e));
      f.append(iconoPlataforma(e.plataforma, 'color'), el('span', 'ev-nombre', e.nombre || '—'));
      if (e.imagen && /^https:\/\//.test(e.imagen)) {
        const img = el('img', 'ev-img');
        img.src = e.imagen; img.alt = '';
        img.onerror = () => img.remove();
        f.append(que, img);
      } else {
        const c = cantidadEvento(e);
        f.append(que, el('b', 'ev-cant', c), el('span', 'ev-hora', hora(e.fecha)));
      }
      return f;
    }));
    eventosVistos = new Set(eventos.map(e => e.id));
  }

  // ---------- Historial de regalos ----------
  // Foto redonda del espectador; sin foto (o si no carga), su inicial.
  function avatar(r) {
    const caja = el('span', 'avatar no-traducir', (Array.from((r.nombre || '?').trim())[0] || '?').toUpperCase());
    if (/^https:\/\//.test(r.avatar || '')) caja.append(imagen(r.avatar, ''));
    return caja;
  }
  function imagen(url, clase) {
    const img = el('img', clase);
    img.src = url;
    img.alt = '';
    img.onerror = () => img.remove();
    return img;
  }
  const diamantes = v => { const b = el('b', 'diamantes', n(v)); b.prepend(icono('diamante')); return b; };
  function dibujarHistorial() {
    const lista = (datos()?.historialRegalos || []).slice().sort((a, b) => b.fecha - a.fecha);
    $('historial-vacio').hidden = lista.length > 0;
    const vistos = historialVisto;
    $('historial').replaceChildren(...lista.map(r => {
      const f = el('div', `regalo${vistos && !vistos.has(r.id) ? ' nuevo' : ''}`);
      const que = el('span', 'r-que');
      const { nombre, cantidad } = r.regalo;
      que.append(el('span', 'r-nombre nombre', r.nombre || '—'), el('span', 'r-regalo no-traducir', cantidad > 1 ? `${nombre} ×${n(cantidad)}` : nombre));
      const der = el('span', 'r-der');
      der.append(diamantes(r.regalo.diamantes), el('span', 'ev-hora', hora(r.fecha)));
      f.append(avatar(r), que);
      if (/^https:\/\//.test(r.imagen || '')) f.append(imagen(r.imagen, 'r-img'));
      f.append(der);
      return f;
    }));
    historialVisto = new Set(lista.map(r => r.id));
  }

  // ---------- Espectadores ----------
  function notaConexion(c) {
    if (c.estado !== 'conectado') return TEXTO_ESTADO[c.estado] || c.estado;
    if (Number.isFinite(c.espectadores)) return '';
    if (c.plataforma === 'twitch' && !sesionTwitch) return 'Inicia sesión en el dock';
    return '';
  }
  function dibujarEspectadores() {
    const activas = activasConexiones().sort((a, b) => ORDEN.indexOf(a.plataforma) - ORDEN.indexOf(b.plataforma));
    const lista = $('plataformas');
    const filas = new Map([...lista.children].map(f => [f.dataset.plataforma, f]));
    lista.replaceChildren(...activas.map(c => {
      let f = filas.get(c.plataforma);
      if (!f) {
        f = el('div', 'fila');
        f.dataset.plataforma = c.plataforma;
        f.append(iconoPlataforma(c.plataforma, 'insignia'), el('span', 'v-nombre', MC.PLATAFORMAS[c.plataforma]?.nombre || c.plataforma), el('b', 'cifra'), el('span', 'v-nota'), el('span', 'v-maximo'));
      }
      const tiene = Number.isFinite(c.espectadores);
      const texto = MC.t(notaConexion(c));
      f.className = `fila${tiene ? '' : ' sin-cifra'}${texto ? '' : ' sin-nota'}`;
      cifra(f.querySelector('.cifra'), c.plataforma, tiene ? c.espectadores : null);
      f.querySelector('.v-nota').textContent = texto;
      f.querySelector('.v-maximo').textContent = Number.isFinite(c.maximo) ? `${MC.t('máx.')} ${n(c.maximo)}` : '';
      return f;
    }));
    const conCifra = activas.filter(c => Number.isFinite(c.espectadores));
    $('total-espectadores').hidden = conCifra.length < 2;
    cifra($('total-cifra'), 'total', conCifra.reduce((s, c) => s + c.espectadores, 0));
    $('espectadores-vacio').hidden = activas.length > 0;
    dibujarGrafica();
  }
  function dibujarGrafica() {
    const e = datos()?.espectadores;
    const serie = e?.serie || [];
    $('pico').textContent = e?.pico ? n(e.pico) : '—';
    $('media').textContent = e?.media != null ? n(e.media) : '—';
    const svg = $('grafica');
    if (serie.length < 2) { svg.replaceChildren(); return; }
    const t0 = serie[0].t, t1 = serie[serie.length - 1].t;
    const max = Math.max(1, e.pico, ...serie.map(p => p.total));
    const x = t => ((t - t0) / Math.max(1, t1 - t0)) * 300;
    const y = v => 76 - (v / max) * 70;
    const puntos = serie.map(p => `${x(p.t).toFixed(1)},${y(p.total).toFixed(1)}`);
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag, attrs) => { const o = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) o.setAttribute(k, v); return o; };
    svg.replaceChildren(
      mk('path', { class: 'area', d: `M0,80 L${puntos.join(' L')} L300,80 Z` }),
      mk('line', { class: 'pico', x1: 0, x2: 300, y1: y(e.pico), y2: y(e.pico) }),
      mk('path', { class: 'linea', d: `M${puntos.join(' L')}` }));
  }

  // ---------- Tops ----------
  function dibujarTop(idLista, idVacio, filas, subtexto, cifraTexto) {
    $(idVacio).hidden = filas.length > 0;
    $(idLista).replaceChildren(...filas.map(r => {
      const li = el('li');
      const nombre = el('span', 't-nombre', r.nombre || '—');
      const sub = subtexto(r);
      if (sub) nombre.append(el('span', 't-sub', sub));
      const cifra = cifraTexto(r);
      li.append(estilo === 'tiktok' ? avatar(r) : iconoPlataforma(r.plataforma, 'color'), nombre, cifra instanceof Node ? cifra : el('b', 't-cifra', cifra));
      return li;
    }));
  }
  function dibujarTops() {
    dibujarTop('top-chat', 'chat-vacio', datos()?.topChat || [], () => '', r => `${n(r.n)} ${MC.t('msj.')}`);
    dibujarTop('top-regalos', 'regalos-vacio', datos()?.topRegalos || [],
      // La cifra principal es lo más valioso (monedas, USD, subs, bits); debajo va lo demás, sin repetirlo.
      r => { const v = r.monedas ? 'monedas' : r.usd ? 'usd' : r.subs ? 'subs' : 'bits'; return [v !== 'subs' && r.subs ? subs(r.subs) : '', v !== 'bits' && r.bits ? `${n(r.bits)} bits` : ''].filter(Boolean).join(' · '); },
      r => (r.monedas ? (estilo === 'tiktok' ? diamantes(r.monedas) : `${n(r.monedas)} 🪙`) : r.usd ? usd(r.usd) : r.subs ? subs(r.subs) : `${n(r.bits)} bits`));
  }

  // ---------- Resumen ----------
  // Métricas del resumen según el estilo: [clave, texto, formato]
  const TILES = {
    general: [['duracion', 'Duración'], ['pico', 'Pico de espectadores'], ['follows', 'Seguidores nuevos'], ['subs', 'Suscripciones'], ['usd', 'Donaciones', 'usd'], ['monedas', 'Monedas de TikTok'], ['bits', 'Bits'], ['mensajes', 'Mensajes'], ['chatters', 'Personas que escriben'], ['raids', 'Raids']],
    // Las seis cifras de «Resultados del LIVE» en LIVE Studio. El resto va en una línea debajo (MAS_TIKTOK).
    tiktok: [
      ['monedas', 'Diamantes', 'corto', 'diamante'], ['dinero', 'Dinero recopilado', 'usd', 'dinero'], ['ahora', 'Espectadores', 'corto', 'personas'],
      ['follows', 'Nuevos seguidores', 'corto', 'seguidor'], ['likes', 'Me gusta', 'corto', 'corazon'], ['regalos', 'Regalos', 'corto', 'regalo'],
    ],
    twitch: [['duracion', 'Duración'], ['pico', 'Pico de espectadores'], ['follows', 'Seguidores nuevos'], ['subs', 'Suscripciones'], ['bits', 'Bits'], ['raids', 'Raids'], ['mensajes', 'Mensajes'], ['chatters', 'Personas que escriben']],
    youtube: [['duracion', 'Duración'], ['pico', 'Pico de simultáneos'], ['mensajes', 'Mensajes del chat'], ['usd', 'Super Chats', 'usd'], ['subs', 'Miembros nuevos'], ['chatters', 'Personas que escriben']],
    kick: [['duracion', 'Duración'], ['pico', 'Pico de espectadores'], ['follows', 'Seguidores nuevos'], ['subs', 'Suscripciones'], ['usd', 'Propinas', 'usd'], ['mensajes', 'Mensajes'], ['chatters', 'Personas que escriben']],
  };
  const MAS_TIKTOK = [['duracion', 'Duración'], ['pico', 'Pico'], ['mensajes', 'Comentarios'], ['compartidos', 'Compartido'], ['donantes', 'Regaladores']];
  // Iconos de línea (24 × 24).
  const ICONOS = {
    diamante: 'M6 3h12l4 6-10 12L2 9z M2 9h20 M8 9l4 12 4-12 M8 9l4-6 4 6',
    dinero: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M15 9c-.5-1.200-1.700-2-3-2-1.700 0-3 .9-3 2.400C9 13 15 11 15 14.600c0 1.500-1.300 2.400-3 2.400-1.400 0-2.600-.8-3-2 M12 5v14',
    personas: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21c0-4 3-6.500 7-6.500s7 2.500 7 6.500 M16 3.500a4 4 0 0 1 0 7 M18.500 15c2.200 1 3.500 3 3.500 6',
    seguidor: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2.500 21c0-4 3.300-6.500 7.500-6.500 1.500 0 2.900.3 4 .9 M19 14v7 M15.500 17.500h7',
    corazon: 'M12 21S3 15.500 3 9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6.500-9 12-9 12z',
    regalo: 'M3 8h18v4H3z M5 12h14v9H5z M12 8v13 M12 8S10.500 3 7.800 3a2.500 2.500 0 0 0 0 5z M12 8s1.500-5 4.200-5a2.500 2.500 0 0 1 0 5z',
  };
  function icono(cual) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', `icono i-${cual}`);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ICONOS[cual]);
    s.append(p);
    return s;
  }
  // 2700 → «2,7K», como en LIVE Studio. Se recorta, no se redondea hacia arriba.
  const corto = v => {
    if (v < 1000) return n(v);
    const [d, u] = v < 1e6 ? [1e3, 'K'] : [1e6, 'M'];
    return `${(Math.floor(v / d * 10) / 10).toLocaleString(MC.idioma === 'en' ? 'en' : 'es')}${u}`;
  };
  function dibujarResumen() {
    if (!sesion) return;
    const d = datos();
    const m = d.meta;
    $('meta').hidden = !m;
    if (m) {
      const fmt = v => (m.tipo === 'usd' ? usd(v) : n(v));
      $('meta-titulo').textContent = m.titulo || MC.t({ seguidores: 'Seguidores nuevos', monedas: 'Monedas de TikTok', usd: 'Donaciones (USD)', subs: 'Suscripciones', espectadores: 'Espectadores ahora' }[m.tipo] || '');
      $('meta-cifras').textContent = `${fmt(m.valor)} / ${fmt(m.objetivo)}`;
      $('meta-barra').style.width = `${m.porcentaje}%`;
      $('meta-pct').textContent = `${m.porcentaje}%`;
    }
    const valor = ([clave, , formato]) => {
      if (clave === 'duracion') return duracion(Date.now() - sesion.inicio);
      if (clave === 'pico') return d.espectadores.pico ? n(d.espectadores.pico) : '—';
      if (clave === 'ahora') return n(d.espectadores.ahora || 0);
      if (clave === 'dinero') return usd(Math.round((d.totales.monedas || 0) * (sesion.usdPorDiamante || 0) * 100) / 100);
      if (formato === 'corto') return corto(d.totales[clave] || 0);
      return formato === 'usd' ? usd(d.totales[clave] || 0) : n(d.totales[clave] || 0);
    };
    $('totales').replaceChildren(...TILES[estilo].map(t => { 
      const c = el('div', 'tarjeta');
      if (t[3]) c.append(icono(t[3]));
      c.append(el('b', '', valor(t)), el('span', '', MC.t(t[1])));
      if (t[2] === 'corto' && d.totales[t[0]] >= 1000) c.title = n(d.totales[t[0]]);
      if (t[0] === 'dinero') c.title = MC.t('Estimación: diamantes por el valor de cada uno, que se cambia en «Meta»');
      return c;
    }));
    $('totales-mas').hidden = estilo !== 'tiktok';
    if (estilo === 'tiktok') $('totales-mas').textContent = MAS_TIKTOK.map(t => `${MC.t(t[1])}: ${valor(t)}`).join(' · ');
  }

  // ---------- Cabecera y títulos de cada plataforma ----------
  const TITULOS = {
    general: {},
    tiktok: { eventos: 'Actividad del LIVE', espectadores: 'Espectadores', resumen: 'Resultados del LIVE', chat: 'Top de comentarios', regalos: 'Mejores espectadores' },
    twitch: { eventos: 'Feed de actividad', espectadores: 'Espectadores', resumen: 'Resumen del directo', chat: 'Top del chat', regalos: 'Top de apoyo' },
    youtube: { eventos: 'Actividad', espectadores: 'Espectadores simultáneos', resumen: 'Analíticas en directo', chat: 'Top del chat', regalos: 'Super Chats y miembros' },
    kick: { eventos: 'Actividad', espectadores: 'Espectadores', resumen: 'Resumen del directo', chat: 'Top del chat', regalos: 'Top de apoyo' },
  };
  const NOMBRE_APP = { tiktok: 'TikTok LIVE Studio', twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick' };
  function dibujarCabecera() {
    for (const h of document.querySelectorAll('h2[data-t]')) { const t = TITULOS[estilo][h.dataset.t]; if (t) h.textContent = MC.t(t); }
    if (!plataforma) return;
    const c = conexiones.find(x => x.plataforma === plataforma);
    const vivo = c?.estado === 'conectado';
    $('cabecera').hidden = false;
    if (!$('cab-logo').firstChild) $('cab-logo').append(iconoPlataforma(plataforma, 'insignia'));
    $('cab-titulo').textContent = NOMBRE_APP[plataforma];
    $('cab-sub').textContent = MC.t('Panel del directo');
    const est = !c || c.estado === 'parado' ? 'Desactivada' : vivo ? 'EN DIRECTO' : (TEXTO_ESTADO[c.estado] || c.estado);
    $('cab-estado').textContent = MC.t(est);
    $('cab-estado').className = `estado${vivo ? ' vivo' : ''}`;
  }

  function dibujarTodo() { dibujarCabecera(); dibujarEventos(); dibujarHistorial(); dibujarEspectadores(); dibujarTops(); dibujarResumen(); }

  // ---------- Meta y reinicio ----------
  const leerConfig = () => fetch('/api/config').then(r => r.json()).then(c => {
    sesionTwitch = !!c.cuentas?.twitch?.conSesion;
    configPanel = c.panel || null;
    dibujarEspectadores();
  }).catch(() => {});

  $('ajustes-meta').onclick = () => {
    const f = $('form-meta');
    f.hidden = !f.hidden;
    $('caja-diamante').hidden = estilo !== 'tiktok';
    $('m-diamante').value = sesion?.usdPorDiamante ?? 0.004;
    const m = configPanel?.meta;
    if (!f.hidden && m) {
      $('m-activa').checked = !!m.activa; $('m-tipo').value = m.tipo; $('m-objetivo').value = m.objetivo; $('m-base').value = m.base; $('m-titulo').value = m.titulo || '';
    }
  };
  $('form-meta').onsubmit = async ev => {
    ev.preventDefault();
    try {
      configPanel = await MC.orden('panel-config', { ...(estilo === 'tiktok' ? { usdPorDiamante: Number($('m-diamante').value) } : {}), meta: { activa: $('m-activa').checked, tipo: $('m-tipo').value, objetivo: $('m-objetivo').value, base: $('m-base').value, titulo: $('m-titulo').value } });
      $('form-meta').hidden = true;
    } catch { /* se queda abierto */ }
  };
  let confirmando = null;
  $('reiniciar').onclick = async ev => {
    const b = ev.currentTarget;
    if (!confirmando) {
      b.textContent = MC.t('¿Seguro?'); b.classList.add('peligro');
      confirmando = setTimeout(() => { confirmando = null; b.textContent = MC.t('Nuevo directo'); b.classList.remove('peligro'); }, 4000);
      return;
    }
    clearTimeout(confirmando); confirmando = null;
    b.textContent = MC.t('Nuevo directo'); b.classList.remove('peligro');
    eventosVistos = null;
    historialVisto = null;
    try { await MC.orden('sesion-reiniciar'); } catch { /* sin conexión */ }
  };

  // La duración avanza sola aunque no llegue nada.
  setInterval(() => { if (sesion) dibujarResumen(); }, 30_000);

  MC.conectar({
    abierta() { $('caida').hidden = true; },
    caida() { $('caida').hidden = false; },
    inicio(e) { conexiones = e.conexiones || []; sesion = e.sesion || null; dibujarTodo(); leerConfig(); },
    conexiones(e) { conexiones = e.lista; dibujarCabecera(); dibujarEspectadores(); },
    sesion(e) { sesion = e.sesion; dibujarTodo(); },
    cuentas() { leerConfig(); },
  });
})();
