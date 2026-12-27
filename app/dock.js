// Dock: conexiones, chat unificado y editor visual del overlay.
/* global MC, document, window, navigator */
(() => {
  const $ = id => document.getElementById(id);
  const feed = $('feed');
  let config = null;
  let conexiones = [];
  const filtro = { tipo: 'todo', plataformas: new Set(), texto: '' };
  // Perfiles de chat: el que se edita a la derecha y el que se usa para ver el chat ('' = todo).
  let perfilEd = 'principal';
  let verComo = '';
  const perfilesTodos = () => (config ? [{ id: 'principal', nombre: 'Principal', overlay: config.overlay, alertas: config.alertas, filtro: config.filtro }, ...(config.perfiles || [])] : []);
  const perfilPor = id => perfilesTodos().find(p => p.id === id) || null;
  // Lo que edita cada pestaña: la apariencia del perfil elegido (la voz es una sola para todos).
  // Secciones que no dependen de los perfiles.
  const esGlobal = seccion => seccion === 'voz' || seccion === 'alertasTiktok' || seccion === 'primero';
  const datosDe = seccion => (esGlobal(seccion) ? config[seccion] : (perfilPor(perfilEd) || perfilPor('principal'))[seccion]);
  const guardarSeccion = seccion => (esGlobal(seccion) || perfilEd === 'principal'
    ? MC.orden('config', { [seccion]: config[seccion] })
    : MC.orden('perfil', { id: perfilEd, [seccion]: datosDe(seccion) }));
  const LIMITE_FEED = 500;

  // ---------- Plataformas ----------

  const CUENTAS = [
    { id: 'twitch', cuentaTwitch: true, campo: 'canal', etiqueta: 'Canal', ejemplo: 'nombre_del_canal', limpiar: v => v.replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').replace(/[/?#].*$/, '') },
    { id: 'youtube', campo: 'canal', etiqueta: 'Canal o enlace del directo', ejemplo: '@tucanal', ayuda: 'Pon tu canal: se conectará solo cada vez que empieces un directo.' },
    { id: 'tiktok', campo: 'canal', etiqueta: 'Usuario de TikTok', ejemplo: '@tuusuario', limpiar: v => v.replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@/, ''), ayuda: 'Solo en la app de escritorio. Pon tu usuario: se conectará solo al empezar el directo.', login: true },
    { id: 'kick', campo: 'canal', etiqueta: 'Canal', ejemplo: 'nombre_del_canal', limpiar: v => v.replace(/^https?:\/\/(www\.)?kick\.com\//i, '').replace(/[/?#].*$/, ''), modos: true },
  ];
  const TEXTO_ESTADO = { parado: 'Desactivado', conectando: 'Conectando…', conectado: 'Conectado', reconectando: 'Reconectando', esperando: 'Esperando directo', revisar: 'Revisar', error: 'Error' };

  const guardarCuenta = async (id, cambios) => { config = await MC.orden('config', { cuentas: { [id]: cambios } }); dibujarCuentas(); };

  // Campo + botón Conectar/Desconectar.
  function formularioCanal(c, cuenta) {
    const form = MC.el('form', 'cuenta-form');
    const input = MC.el('input');
    input.value = cuenta[c.campo] || '';
    input.placeholder = c.ejemplo;
    input.setAttribute('aria-label', c.etiqueta);
    const boton = MC.el('button', cuenta.activa ? 'secundario' : 'principal', cuenta.activa ? 'Desconectar' : 'Conectar');
    form.append(input, boton);
    form.onsubmit = ev => {
      ev.preventDefault();
      const valor = c.limpiar ? c.limpiar(input.value.trim()) : input.value.trim();
      const activar = !cuenta.activa || valor !== cuenta[c.campo];
      if (activar && !valor) return input.focus();
      guardarCuenta(c.id, { [c.campo]: valor, activa: activar });
    };
    return form;
  }

  // Kick: con la cuenta del streamer (API oficial) o sin cuenta (ventana, solo app de escritorio).
  function cuerpoKick(c, cuenta, tarjeta) {
    const modos = MC.el('div', 'segmentos modos');
    for (const [valor, texto] of [['oficial', 'Con mi cuenta'], ['ventana', 'Sin cuenta']]) {
      const b = MC.el('button', cuenta.modo === valor ? 'activo' : null, texto);
      b.type = 'button';
      b.onclick = () => { if (cuenta.modo !== valor) guardarCuenta('kick', { modo: valor, activa: false }); };
      modos.append(b);
    }
    tarjeta.append(modos);

    if (cuenta.modo === 'ventana') {
      tarjeta.append(formularioCanal(c, cuenta));
      return 'Solo en la app de escritorio: abre el chat de Kick en una ventana oculta. Trae chat, subs, regalos y raids (sin follows).';
    }
    if (!cuenta.puenteListo) {
      tarjeta.append(MC.el('p', 'detalle', 'Falta la dirección del servidor puente de Kick.'));
    } else if (!cuenta.conSesion) {
      const b = MC.el('button', 'principal ancho', 'Iniciar sesión con Kick');
      b.onclick = () => window.open('/kick/login', '_blank');
      tarjeta.append(b);
    } else {
      const fila = MC.el('div', 'cuenta-form');
      fila.append(MC.el('span', 'usuario', `@${cuenta.usuario || 'kick'}`));
      const b = MC.el('button', cuenta.activa ? 'secundario' : 'principal', cuenta.activa ? 'Desconectar' : 'Conectar');
      b.onclick = () => guardarCuenta('kick', { activa: !cuenta.activa });
      fila.append(b);
      tarjeta.append(fila);
      const salir = MC.el('button', 'enlace', 'Cerrar sesión');
      salir.onclick = async () => { config = await MC.orden('kick-salir'); dibujarCuentas(); };
      tarjeta.append(salir);
    }
    // Dirección del puente: solo hace falta si no viene configurada en la app.
    const avanzado = MC.el('details', 'avanzado');
    if (!cuenta.puenteListo) avanzado.open = true;
    avanzado.append(MC.el('summary', null, 'Servidor puente'));
    const f = MC.el('form', 'cuenta-form');
    const input = MC.el('input');
    input.value = cuenta.puente || '';
    input.placeholder = 'https://…workers.dev';
    input.setAttribute('aria-label', 'Dirección del servidor puente de Kick');
    f.append(input, MC.el('button', null, 'Guardar'));
    f.onsubmit = ev => { ev.preventDefault(); guardarCuenta('kick', { puente: input.value.trim().replace(/\/+$/, ''), activa: false }); };
    avanzado.append(f);
    tarjeta.append(avanzado);
    return cuenta.conSesion ? '' : 'Inicia sesión una vez: trae chat, follows, subs, regalos, KICKs y canjes.';
  }

  // Cuenta de Twitch opcional: inicio de sesión por código (twitch.tv/activate).
  let codigoTwitch = null;
  // Caja con el código de dispositivo (Twitch y Google): se abre la página, se escribe el código y se espera.
  function cajaCodigo(caja, codigo, texto, cancelar) {
    caja.append(MC.el('p', 'detalle', texto), MC.el('div', 'codigo', codigo.codigo));
    const abrir = MC.el('a', 'boton principal ancho', 'Abrir la página del código');
    abrir.href = codigo.url;
    abrir.target = '_blank';
    abrir.rel = 'noopener';
    const c = MC.el('button', 'enlace', 'Cancelar');
    c.onclick = cancelar;
    caja.append(abrir, c);
  }
  const iniciarTwitch = async () => {
    try { codigoTwitch = await MC.orden('twitch-login'); } catch (e) { alert(MC.t(e.message)); }
    dibujarCuentas();
  };
  function cuerpoTwitch(cuenta, tarjeta) {
    const caja = MC.el('div', 'sesion-twitch');
    if (codigoTwitch) {
      cajaCodigo(caja, codigoTwitch, 'Abre twitch.tv/activate e introduce este código:', () => { codigoTwitch = null; MC.orden('twitch-cancelar'); dibujarCuentas(); });
    } else if (cuenta.conSesion) {
      caja.append(MC.el('span', 'usuario', `Sesión: @${cuenta.usuario || 'twitch'}`));
      const salir = MC.el('button', 'enlace', 'Cerrar sesión');
      salir.onclick = async () => { config = await MC.orden('twitch-salir'); dibujarCuentas(); };
      caja.append(salir);
      if (!cuenta.puedeModerar) {
        const b = MC.el('button', 'enlace', 'Activar moderación (borrar, expulsar y banear)');
        b.onclick = iniciarTwitch;
        caja.append(b);
      }
    } else if (cuenta.clientIdListo) {
      const b = MC.el('button', 'enlace', 'Iniciar sesión en Twitch (follows, canjes, avatares, moderación)');
      b.onclick = iniciarTwitch;
      caja.append(b);
    }
    if (!cuenta.conSesion) {
      const avanzado = MC.el('details', 'avanzado');
      avanzado.append(MC.el('summary', null, 'Client ID de Twitch'));
      const f = MC.el('form', 'cuenta-form');
      const input = MC.el('input');
      input.value = cuenta.clientId || '';
      input.placeholder = 'Client ID (aplicación pública)';
      input.setAttribute('aria-label', 'Client ID de la aplicación de Twitch');
      f.append(input, MC.el('button', null, 'Guardar'));
      f.onsubmit = ev => { ev.preventDefault(); guardarCuenta('twitch', { clientId: input.value.trim() }); };
      avanzado.append(f);
      caja.append(avanzado);
    }
    tarjeta.append(caja);
  }

  // YouTube: el chat se lee sin cuenta; para moderar hace falta una cuenta de Google y un ID de cliente propio.
  let codigoYouTube = null;
  function cuerpoYouTube(cuenta, tarjeta) {
    const caja = MC.el('div', 'sesion-twitch');
    if (codigoYouTube) {
      cajaCodigo(caja, codigoYouTube, 'Abre google.com/device e introduce este código:', () => { codigoYouTube = null; MC.orden('youtube-cancelar'); dibujarCuentas(); });
    } else if (cuenta.puedeModerar) {
      caja.append(MC.el('span', 'usuario', 'Moderación activada'));
      const salir = MC.el('button', 'enlace', 'Cerrar sesión de Google');
      salir.onclick = async () => { config = await MC.orden('youtube-salir'); dibujarCuentas(); };
      caja.append(salir);
    } else if (cuenta.clientId && cuenta.secretoListo) {
      const b = MC.el('button', 'enlace', 'Activar moderación con Google');
      b.onclick = async () => {
        try { codigoYouTube = await MC.orden('youtube-login'); } catch (e) { alert(MC.t(e.message)); }
        dibujarCuentas();
      };
      caja.append(b);
    }
    if (!cuenta.puedeModerar) {
      const avanzado = MC.el('details', 'avanzado');
      avanzado.append(MC.el('summary', null, 'Moderar en YouTube (ID de cliente de Google)'));
      avanzado.append(MC.el('p', 'detalle', 'En Google Cloud crea un ID de cliente de tipo «TV y dispositivos de entrada limitada» con la API de YouTube Data v3 activada, y pega aquí su ID y su secreto.'));
      const f = MC.el('form', 'cuenta-form');
      const id = MC.el('input');
      id.value = cuenta.clientId || '';
      id.placeholder = 'ID de cliente';
      id.setAttribute('aria-label', 'ID de cliente de Google');
      const secreto = MC.el('input');
      secreto.type = 'password';
      secreto.placeholder = cuenta.secretoListo ? 'Secreto guardado' : 'Secreto del cliente';
      secreto.setAttribute('aria-label', 'Secreto del cliente de Google');
      f.append(id, secreto, MC.el('button', null, 'Guardar'));
      f.onsubmit = ev => {
        ev.preventDefault();
        const cambios = { clientId: id.value.trim() };
        if (secreto.value.trim()) cambios.clientSecret = secreto.value.trim();
        guardarCuenta('youtube', cambios);
      };
      avanzado.append(f);
      caja.append(avanzado);
    }
    tarjeta.append(caja);
  }

  function dibujarCuentas() {
    const lista = $('lista-cuentas');
    lista.replaceChildren();
    for (const c of CUENTAS) {
      const p = MC.PLATAFORMAS[c.id];
      const tarjeta = MC.el('div', 'cuenta');
      const cab = MC.el('div', 'cuenta-cab');
      cab.append(MC.iconoPlataforma(c.id), MC.el('strong', null, p.nombre));
      tarjeta.append(cab);
      if (c.pronto) {
        cab.append(MC.el('span', 'estado pronto', 'Próximamente'));
        tarjeta.classList.add('inactiva');
        lista.append(tarjeta);
        continue;
      }
      const cuenta = config.cuentas[c.id];
      const est = conexiones.find(x => x.plataforma === c.id) || { estado: 'parado' };
      const estado = MC.el('span', `estado e-${est.estado}`, TEXTO_ESTADO[est.estado] || est.estado);
      if (est.detalle) estado.title = est.detalle;
      const vista = MC.el('span', 'espectadores');
      vista.dataset.plataforma = c.id;
      vista.title = 'Espectadores en directo';
      vista.append(MC.el('i', 'ico ico-espectadores'), MC.el('b'));
      cab.append(vista, estado);

      let ayuda = c.ayuda;
      if (c.modos) ayuda = cuerpoKick(c, cuenta, tarjeta);
      else tarjeta.append(formularioCanal(c, cuenta));
      if (c.cuentaTwitch) cuerpoTwitch(cuenta, tarjeta);
      if (c.id === 'youtube') cuerpoYouTube(cuenta, tarjeta);
      if (c.login) {
        // Algunos directos solo se ven con sesión iniciada: abre TikTok en una ventana de la app.
        const b = MC.el('button', 'enlace', 'Iniciar sesión en TikTok (opcional)');
        b.onclick = () => MC.orden('tiktok-login').catch(e => alert(MC.t(e.message)));
        tarjeta.append(b);
        // Temporal: para averiguar cómo moderar TikTok con la sesión iniciada.
        const d = MC.el('button', 'enlace', 'Descubrir moderación de TikTok (avanzado)');
        d.onclick = () => MC.orden('tiktok-descubrir').then(r => alert(`${MC.t('Anotando en')}: ${r.archivo}`)).catch(e => alert(MC.t(e.message)));
        tarjeta.append(d);
      }
      if (est.detalle && est.estado !== 'parado') tarjeta.append(MC.el('p', 'detalle', est.detalle));
      else if (!cuenta.activa && ayuda) tarjeta.append(MC.el('p', 'detalle', ayuda));
      lista.append(tarjeta);
    }
    dibujarFiltrosPlataforma();
    pintarEspectadores();
  }

  // Espectadores por plataforma (en cada tarjeta) y el total en la cabecera. Se actualiza en su sitio, sin
  // redibujar las tarjetas: TikTok manda la cifra cada pocos segundos y no debe borrar lo que se está escribiendo.
  function pintarEspectadores() {
    const con = conexiones.filter(x => Number.isFinite(x.espectadores));
    for (const nodo of document.querySelectorAll('.cuenta .espectadores')) {
      const est = con.find(x => x.plataforma === nodo.dataset.plataforma);
      nodo.hidden = !est;
      if (est) nodo.querySelector('b').textContent = est.espectadores.toLocaleString();
    }
    // Cabecera: logo de cada plataforma con su cifra y, si hay más de una, el total.
    const chip = $('espectadores-total');
    chip.hidden = !con.length;
    const partes = con.map(x => {
      const p = MC.el('span', 'espectadores');
      p.append(MC.iconoPlataforma(x.plataforma), MC.el('b', null, x.espectadores.toLocaleString()));
      return p;
    });
    if (con.length > 1) {
      const total = MC.el('span', 'espectadores total');
      total.append(MC.el('i', 'ico ico-espectadores'), MC.el('b', null, con.reduce((s, x) => s + x.espectadores, 0).toLocaleString()));
      partes.push(total);
    }
    chip.replaceChildren(...partes);
    chip.title = 'Espectadores en directo';
  }
  // URL del panel de espectadores (panel personalizado de OBS).
  const urlEspectadores = `${window.location.origin}/espectadores`;
  $('url-espectadores').textContent = urlEspectadores;
  $('copiar-espectadores').onclick = async () => {
    await navigator.clipboard.writeText(urlEspectadores);
    $('copiar-espectadores').querySelector('span').textContent = '¡Copiada!';
    setTimeout(() => { $('copiar-espectadores').querySelector('span').textContent = 'Copiar'; }, 1500);
  };

  // ¿Cambió algo más que los espectadores? Solo entonces hace falta redibujar las tarjetas.
  const firmaConexiones = l => JSON.stringify(l.map(({ espectadores, maximo, ...resto }) => resto));

  // ---------- Chat ----------

  function pasaFiltro(m) {
    if (verComo && !MC.pasaPerfil(m, perfilPor(verComo)?.filtro)) return false;
    if (filtro.tipo === 'eventos' && m.tipo === 'mensaje') return false;
    if (filtro.plataformas.size && !filtro.plataformas.has(m.plataforma)) return false;
    if (filtro.texto && !`${m.autor.nombre} ${m.texto} ${m.titulo}`.toLowerCase().includes(filtro.texto)) return false;
    return true;
  }

  // El chat del dock nunca crece más que la ventana: al entrar un mensaje nuevo se quitan los más antiguos
  // que ya no caben, así siempre se ve lo último sin tener que bajar. Los ocultos por un filtro no ocupan
  // sitio y se quedan (hasta LIMITE_FEED) para que al quitar el filtro vuelvan a verse.
  function ajustar() {
    let n = feed.firstElementChild;
    while (n && n !== feed.lastElementChild && feed.scrollHeight > feed.clientHeight + 1) {
      const sig = n.nextElementSibling;
      if (!n.hidden) n.remove();
      n = sig;
    }
    feed.scrollTop = feed.scrollHeight;
  }
  // Las imágenes (emotes, avatares, regalos) cargan después y estiran el mensaje.
  feed.addEventListener('load', ajustar, true);
  window.addEventListener('resize', ajustar);

  // Menú de moderación de un mensaje: borrar, expulsar un rato o banear, con la cuenta de esa plataforma.
  const DURACIONES = [[60, '1 minuto'], [600, '10 minutos'], [3600, '1 hora'], [86400, '24 horas']];
  const PERMISO = {
    twitch: 'Falta el permiso de moderación: en la tarjeta de Twitch pulsa «Activar moderación».',
    youtube: 'Para moderar YouTube inicia sesión con Google en la tarjeta de YouTube.',
    kick: 'Para moderar Kick cierra sesión y vuelve a iniciarla en la tarjeta de Kick (modo «Con mi cuenta»).',
  };
  function cerrarMenuModeracion() { document.querySelector('.menu-mod')?.remove(); }
  document.addEventListener('click', cerrarMenuModeracion);
  function abrirMenuModeracion(boton, m) {
    cerrarMenuModeracion();
    if (!config?.cuentas?.[m.plataforma]?.puedeModerar) return alert(MC.t(PERMISO[m.plataforma]));
    const menu = MC.el('div', 'menu-mod');
    const hacer = async (accion, segundos, aviso) => {
      cerrarMenuModeracion();
      if (aviso && !confirm(MC.t(aviso))) return;
      try { await MC.orden('moderar', { accion, segundos, m: { id: m.id, plataforma: m.plataforma, texto: m.texto, fecha: m.fecha, autor: { id: m.autor.id, nombre: m.autor.nombre } } }); } catch (e) { alert(MC.t(e.message)); }
    };
    const item = (texto, f, peligro) => { const b = MC.el('button', peligro ? 'peligro' : null, texto); b.onclick = f; menu.append(b); };
    menu.append(MC.el('div', 'menu-mod-cab', m.autor.nombre));
    item('Borrar mensaje', () => hacer('borrar'));
    for (const [seg, etiqueta] of DURACIONES) item(`Expulsar ${etiqueta}`, () => hacer('expulsar', seg));
    item('Banear', () => hacer('banear', 0, `¿Banear a ${m.autor.nombre} de forma permanente?`), true);
    document.body.append(menu);
    const r = boton.getBoundingClientRect();
    menu.style.top = `${Math.min(r.bottom + 2, innerHeight - menu.offsetHeight - 4)}px`;
    menu.style.left = `${Math.max(4, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 4))}px`;
  }

  function anadir(m, { animar = true } = {}) {
    const ov = config?.overlay || {};
    // En el dock (fondo oscuro) un color fijo o de plataforma se mantiene; el resto, con el tema elegido.
    const nodo = MC.dibujarMensaje(m, { colorNombre: ov.colorNombre, temaNombres: ov.temaNombres, nombreFijo: ov.nombreFijo });
    nodo._m = m;
    const hora = MC.el('time', 'hora', new Date(m.fecha).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    nodo.prepend(hora);
    const acciones = MC.el('div', 'acciones');
    const b1 = MC.el('button', 'con-icono');
    b1.append(MC.el('i', 'ico ico-destacar'));
    b1.title = 'Destacar en el overlay';
    b1.onclick = () => MC.orden('destacar', { id: nodo.classList.contains('es-destacado') ? null : m.id });
    const b2 = MC.el('button', 'con-icono');
    b2.append(MC.el('i', 'ico ico-limpiar-chat'));
    b2.title = 'Quitar del overlay';
    b2.onclick = () => MC.orden('ocultar', { id: m.id });
    acciones.append(b1, b2);
    // Moderación en la plataforma de origen (TikTok no tiene API de moderación).
    if (m.tipo === 'mensaje' && ['twitch', 'youtube', 'kick'].includes(m.plataforma)) {
      const b3 = MC.el('button', 'con-icono', '🛡');
      b3.title = 'Moderar';
      b3.onclick = ev => { ev.stopPropagation(); abrirMenuModeracion(b3, m); };
      acciones.append(b3);
    }
    nodo.append(acciones);
    if (animar) nodo.classList.add('nuevo');
    // Clic en un mensaje cortado: se despliega entero (otro clic lo vuelve a plegar). Los botones no cuentan.
    nodo.addEventListener('click', e => {
      if (e.target.closest('button, a') || !(nodo.classList.contains('cortado') || nodo.classList.contains('expandido'))) return;
      nodo.classList.toggle('expandido');
      if (!nodo.classList.contains('expandido')) marcarCortado(nodo);
      else nodo.classList.remove('cortado');
    });
    requestAnimationFrame(() => { marcarCortado(nodo); ajustar(); });
    nodo.hidden = !pasaFiltro(m);
    feed.append(nodo);
    while (feed.children.length > LIMITE_FEED) feed.firstChild.remove();
    $('vacio').hidden = true;
    ajustar();
  }

  // Una plataforma volvió tras un corte: lo que se escribió mientras tanto no llegó. Se marca en el chat del dock
  // (no en el overlay) para que el streamer sepa que puede faltar algo.
  function anadirHueco(e) {
    const s = Math.max(1, Math.round((e.hasta - e.desde) / 1000));
    const dur = s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
    const nombre = MC.PLATAFORMAS[e.plataforma]?.nombre || e.plataforma;
    const nodo = MC.el('div', 'hueco');
    nodo.append(
      MC.el('time', 'hora', new Date(e.hasta).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
      MC.el('span', null, `${nombre} se reconectó tras ${dur} sin conexión: puede faltar algún mensaje`),
    );
    feed.append(nodo);
    while (feed.children.length > LIMITE_FEED) feed.firstChild.remove();
    ajustar();
  }

  function refiltrar() {
    // Las marcas de hueco (sin _m) se ven siempre.
    for (const n of feed.children) n.hidden = n._m ? !pasaFiltro(n._m) : false;
    ajustar();
  }

  function dibujarFiltrosPlataforma() {
    const caja = $('filtros-plataforma');
    caja.replaceChildren();
    for (const id of ['twitch', 'youtube', 'tiktok', 'kick']) {
      const b = MC.el('button', `filtro plat-filtro${filtro.plataformas.has(id) ? ' activo' : ''}`);
      b.append(MC.iconoPlataforma(id));
      b.title = `Solo ${MC.PLATAFORMAS[id].nombre}`;
      b.onclick = () => {
        if (filtro.plataformas.has(id)) filtro.plataformas.delete(id); else filtro.plataformas.add(id);
        dibujarFiltrosPlataforma();
        refiltrar();
      };
      caja.append(b);
    }
  }

  for (const b of document.querySelectorAll('[data-filtro]')) {
    b.onclick = () => {
      filtro.tipo = b.dataset.filtro;
      document.querySelectorAll('[data-filtro]').forEach(x => x.classList.toggle('activo', x === b));
      refiltrar();
    };
  }
  $('buscar').oninput = e => { filtro.texto = e.target.value.trim().toLowerCase(); refiltrar(); };
  for (const b of document.querySelectorAll('[data-prueba]')) b.onclick = () => MC.orden('prueba', { tipo: b.dataset.prueba });

  // Envío automático de pruebas (lo hace el servidor, así sigue aunque se cierre el dock).
  const enviarAuto = () => MC.orden('prueba-auto', { activo: $('auto-activo').checked, mensajes: Number($('auto-mensajes').value), eventos: Number($('auto-eventos').value) });
  $('auto-activo').onchange = enviarAuto;
  for (const id of ['auto-mensajes', 'auto-eventos']) $(id).onchange = () => { if ($('auto-activo').checked) enviarAuto(); };
  function mostrarAuto(e) {
    $('auto-activo').checked = !!e.activo;
    $('auto-mensajes').value = e.mensajes;
    $('auto-eventos').value = e.eventos;
    document.querySelector('.prueba-auto').classList.toggle('en-marcha', !!e.activo);
  }

  function marcarOcultos(ids) {
    for (const id of ids) feed.querySelectorAll(`.msg[data-id="${CSS.escape(id)}"]`).forEach(n => n.classList.add('oculto'));
  }
  function marcarDestacado(m) {
    feed.querySelectorAll('.es-destacado').forEach(n => n.classList.remove('es-destacado'));
    if (m) feed.querySelectorAll(`.msg[data-id="${CSS.escape(m.id)}"]`).forEach(n => n.classList.add('es-destacado'));
  }

  // ---------- Editor de overlays (pestañas Chat y Alertas) ----------

  const FUENTES = ['Segoe UI', 'Arial', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Consolas', 'Impact', 'Comic Sans MS', ...MC.FUENTES_GOOGLE];
  const PESTANAS = {
    chat: {
      seccion: 'overlay', ruta: '/overlay', ayuda: 'En OBS: Fuente → Navegador → pega esta URL. Recomendado 450 × 800.',
      // Estilos rápidos: cambian varias opciones de una vez. Luego se puede retocar cualquier cosa.
      rapidos: [
        ['Oscuro', { tema: 'tarjetas', colorFondo: '#100e18', fondo: 0.55, colorTexto: '#ffffff', colorNombre: 'usuario', contorno: 1, iconoEstilo: 'color', grosor: 'normal', separacion: 'normal' }],
        ['Claro', { tema: 'burbujas', colorFondo: '#ffffff', fondo: 0.92, colorTexto: '#1b1824', colorNombre: 'usuario', contorno: 0, iconoEstilo: 'color', grosor: 'normal', separacion: 'normal' }],
        ['Neón', { tema: 'neon', acento: '#00e5ff', colorFondo: '#0a0812', fondo: 0.7, colorTexto: '#ffffff', colorNombre: 'plataforma', contorno: 1, iconoEstilo: 'color', grosor: 'negrita' }],
        ['Solo texto', { tema: 'limpio', fondo: 0, colorTexto: '#ffffff', colorNombre: 'usuario', contorno: 2, iconoEstilo: 'blanco', grosor: 'negrita', separacion: 'compacta' }],
        ['Cristal', { tema: 'cristal', colorTexto: '#ffffff', fondo: 0.6, colorNombre: 'usuario', contorno: 1, iconoEstilo: 'insignia' }],
      ],
      controles: [
        { titulo: 'Tamaño y posición', abierto: true, ayuda: 'Pon en OBS la fuente de navegador con este mismo tamaño. La vista previa lo muestra a escala.' },
        { tipo: 'presets', t: 'Tamaños rápidos', op: [
          ['Vertical 450 × 800', { fuenteAncho: 450, fuenteAlto: 800, ancho: 0, alto: 0, margen: 0 }],
          ['Columna en escena 1080p', { fuenteAncho: 1920, fuenteAlto: 1080, ancho: 420, alto: 900, anclaje: 'abajo-izquierda', margen: 30 }],
          ['Banda inferior 1080p', { fuenteAncho: 1920, fuenteAlto: 1080, ancho: 1100, alto: 260, anclaje: 'abajo-centro', margen: 20 }],
          ['Esquina derecha 1080p', { fuenteAncho: 1920, fuenteAlto: 1080, ancho: 480, alto: 520, anclaje: 'abajo-derecha', margen: 30 }],
          ['Pantalla completa 1080p', { fuenteAncho: 1920, fuenteAlto: 1080, ancho: 0, alto: 0, margen: 0 }],
        ] },
        { k: 'fuenteAncho', t: 'Ancho de la fuente en OBS', tipo: 'numero', min: 100, max: 3840, u: 'px' },
        { k: 'fuenteAlto', t: 'Alto de la fuente en OBS', tipo: 'numero', min: 100, max: 2160, u: 'px' },
        { k: 'ancho', t: 'Ancho del chat', tipo: 'numero', min: 0, max: 3840, u: 'px', ayuda: '0 = todo el ancho' },
        { k: 'alto', t: 'Alto del chat', tipo: 'numero', min: 0, max: 2160, u: 'px', ayuda: '0 = todo el alto' },
        { k: 'anclaje', t: 'Posición del chat', tipo: 'anclaje' },
        { k: 'margen', t: 'Margen al borde', tipo: 'rango', min: 0, max: 200, paso: 5, u: 'px' },
        { titulo: 'Estilo', abierto: true },
        { k: 'tema', t: 'Estilo', tipo: 'opciones', op: [['tarjetas', 'Tarjetas'], ['limpio', 'Limpio'], ['burbujas', 'Burbujas'], ['neon', 'Neón'], ['cristal', 'Cristal']] },
        { k: 'tamano', t: 'Tamaño del texto', tipo: 'rango', min: 12, max: 48, paso: 1, u: 'px' },
        { k: 'fondo', t: 'Transparencia del fondo', tipo: 'rango', min: 0, max: 1, paso: 0.05, u: '%', invertir: true, mostrar: v => Math.round(v * 100) },
        { k: 'opacidad', t: 'Transparencia del chat', tipo: 'rango', min: 0, max: 0.8, paso: 0.05, u: '%', invertir: true, mostrar: v => Math.round(v * 100) },
        { titulo: 'Colores', abierto: true },
        { k: 'colorTexto', t: 'Color del texto', tipo: 'color' },
        { k: 'colorFondo', t: 'Color del fondo', tipo: 'color' },
        { k: 'colorNombre', t: 'Color de los nombres', tipo: 'opciones', op: [['usuario', 'El de cada usuario'], ['tema', 'Tema de colores'], ['plataforma', 'De la plataforma'], ['fijo', 'Uno fijo']] },
        { k: 'temaNombres', t: 'Tema de colores', tipo: 'paleta', si: o => o.colorNombre === 'tema' || o.colorNombre === 'usuario', ayuda: o => (o.colorNombre === 'usuario' ? 'Para quien no eligió color en su plataforma.' : 'Cada persona tiene siempre el mismo color.') },
        { k: 'nombreFijo', t: 'Color fijo de los nombres', tipo: 'color', si: o => o.colorNombre === 'fijo' },
        { k: 'acento', t: 'Color de acento (Neón, Cristal, eventos)', tipo: 'color' },
        { titulo: 'Texto' },
        { k: 'fuente', t: 'Fuente', tipo: 'lista', op: FUENTES },
        { k: 'grosor', t: 'Grosor', tipo: 'opciones', op: [['normal', 'Normal'], ['negrita', 'Negrita']] },
        { k: 'interlineado', t: 'Interlineado', tipo: 'rango', min: 1, max: 2, paso: 0.05, mostrar: v => `${(Math.round(v * 100) / 100).toLocaleString('es')}${v >= 1.3 && v <= 1.5 ? ' (recomendado)' : ''}` },
        { k: 'contorno', t: 'Contorno del texto', tipo: 'opciones', op: [[0, 'Ninguno'], [1, 'Fino'], [2, 'Grueso']] },
        { k: 'tamEmotes', t: 'Tamaño de los emotes', tipo: 'rango', min: 1, max: 3, paso: 0.1, mostrar: v => `${Math.round(v * 100) / 100}×` },
        { k: 'recortar', t: 'Cortar mensajes largos', tipo: 'rango', min: 0, max: 300, paso: 10, mostrar: v => (v ? `a ${v} letras` : 'no') },
        { k: 'lineas', t: 'Máximo de líneas por mensaje', tipo: 'rango', min: 0, max: 10, paso: 1, mostrar: v => (v ? `${v} ${v === 1 ? 'línea' : 'líneas'}` : 'sin límite') },
        { titulo: 'Disposición' },
        { k: 'disposicion', t: 'Nombre y mensaje', tipo: 'opciones', op: [['linea', 'En una línea'], ['dos', 'En dos líneas']] },
        { k: 'lado', t: 'Lado', tipo: 'opciones', op: [['izquierda', 'Izquierda'], ['derecha', 'Derecha']] },
        { k: 'alinear', t: 'Los nuevos entran por', tipo: 'opciones', op: [['abajo', 'Abajo'], ['arriba', 'Arriba']] },
        { k: 'separacion', t: 'Separación', tipo: 'opciones', op: [['compacta', 'Compacta'], ['normal', 'Normal'], ['amplia', 'Amplia']] },
        { k: 'maximo', t: 'Mensajes a la vez', tipo: 'rango', min: 1, max: 30, paso: 1 },
        { k: 'duracion', t: 'Desaparecen tras', tipo: 'rango', min: 0, max: 120, paso: 5, u: 's', mostrar: v => (v ? v : 'nunca') },
        { k: 'animacion', t: 'Animación', tipo: 'opciones', op: [['deslizar', 'Deslizar'], ['aparecer', 'Aparecer'], ['ninguna', 'Ninguna']] },
        { k: 'agrupar', t: 'Agrupar mensajes seguidos de la misma persona', tipo: 'si' },
        { k: 'difuminar', t: 'Difuminar el borde del chat', tipo: 'si' },
        { titulo: 'Qué se muestra' },
        { k: 'iconoEstilo', t: 'Logotipo de la plataforma', tipo: 'opciones', op: [['color', 'A color'], ['insignia', 'Insignia'], ['blanco', 'Blanco']] },
        { k: 'plataforma', t: 'Mostrar el logotipo', tipo: 'si' },
        { k: 'roles', t: 'Insignias', tipo: 'si' },
        { k: 'avatar', t: 'Avatares', tipo: 'si' },
        { k: 'eventos', t: 'Subs, donaciones y raids', tipo: 'si' },
        { k: 'soloEventos', t: 'Solo eventos (sin chat)', tipo: 'si' },
        { titulo: 'Filtros' },
        { k: 'ocultarComandos', t: 'Ocultar comandos (!algo)', tipo: 'si' },
        { k: 'ocultarLargos', t: 'Ocultar mensajes de más de', tipo: 'rango', min: 0, max: 500, paso: 10, mostrar: v => (v ? `${v} letras` : 'no ocultar') },
        { k: 'ocultarBots', t: 'Ocultar bots', tipo: 'si' },
        { k: 'bots', t: 'Bots (separados por comas)', tipo: 'texto' },
      ],
    },
    alertas: {
      seccion: 'alertas', ruta: '/alertas', ayuda: 'En OBS: Fuente → Navegador → pega esta URL, a pantalla completa (1920 × 1080). Activa "Controlar audio mediante OBS" para el sonido.',
      controles: [
        { titulo: 'Qué alertas salen', abierto: true },
        { k: 'tipos.follow', t: 'Follows', tipo: 'si', probar: 'follow' },
        { k: 'tipos.suscripcion', t: 'Suscripciones y miembros', tipo: 'si', probar: 'suscripcion' },
        { k: 'tipos.regalo_subs', t: 'Subs regalados', tipo: 'si', probar: 'regalo_subs' },
        { k: 'tipos.donacion', t: 'Donaciones, bits, regalos y KICKs', tipo: 'si', probar: 'donacion' },
        { k: 'tipos.raid', t: 'Raids', tipo: 'si', probar: 'raid' },
        { k: 'tipos.aviso', t: 'Canjes de puntos', tipo: 'si', probar: 'aviso' },
        { k: 'minimoUsd', t: 'Donación mínima', tipo: 'rango', min: 0, max: 50, paso: 1, mostrar: v => (v ? `${v} USD aprox.` : 'todas') },
        { titulo: 'Tamaño y posición', ayuda: 'Pon en OBS la fuente de navegador con este mismo tamaño (normalmente el de tu escena).' },
        { k: 'fuenteAncho', t: 'Ancho de la fuente en OBS', tipo: 'numero', min: 100, max: 3840, u: 'px' },
        { k: 'fuenteAlto', t: 'Alto de la fuente en OBS', tipo: 'numero', min: 100, max: 2160, u: 'px' },
        { k: 'anchoAlerta', t: 'Ancho de la alerta', tipo: 'rango', min: 0, max: 1600, paso: 20, mostrar: v => (v ? `${v} px` : 'automático') },
        { k: 'lado', t: 'Lado', tipo: 'opciones', op: [['izquierda', 'Izquierda'], ['centro', 'Centro'], ['derecha', 'Derecha']] },
        { titulo: 'Aspecto' },
        { k: 'estilo', t: 'Estilo', tipo: 'opciones', op: [['neon', 'Neón'], ['clasico', 'Clásico'], ['minimal', 'Minimal']] },
        { k: 'acento', t: 'Color de acento', tipo: 'color' },
        { k: 'fuente', t: 'Fuente', tipo: 'lista', op: FUENTES },
        { k: 'posicion', t: 'Posición', tipo: 'opciones', op: [['arriba', 'Arriba'], ['centro', 'Centro'], ['abajo', 'Abajo']] },
        { k: 'tamano', t: 'Tamaño', tipo: 'rango', min: 18, max: 72, paso: 1, u: 'px' },
        { k: 'duracion', t: 'Tiempo en pantalla', tipo: 'rango', min: 3, max: 20, paso: 1, u: 's' },
        { k: 'mensaje', t: 'Mostrar el mensaje que la acompaña', tipo: 'si' },
        { titulo: 'Animación y texto' },
        { k: 'entrada', t: 'Animación de entrada', tipo: 'lista', op: [['rebote', 'Rebote'], ['aparecer', 'Aparecer'], ['desde-abajo', 'Desde abajo'], ['desde-arriba', 'Desde arriba'], ['desde-izquierda', 'Desde la izquierda'], ['desde-derecha', 'Desde la derecha'], ['zoom', 'Zoom'], ['girar', 'Girar'], ['sacudir', 'Sacudir'], ['ninguna', 'Ninguna']] },
        { k: 'salida', t: 'Animación de salida', tipo: 'lista', op: [['desvanecer', 'Desvanecer'], ['hacia-arriba', 'Hacia arriba'], ['hacia-abajo', 'Hacia abajo'], ['zoom', 'Zoom'], ['ninguna', 'Ninguna']] },
        { k: 'disposicion', t: 'Texto respecto a la imagen', tipo: 'opciones', op: [['derecha', 'A la derecha'], ['izquierda', 'A la izquierda'], ['debajo', 'Debajo'], ['encima', 'Encima'], ['superpuesto', 'Superpuesto']] },
        { k: 'alinearTexto', t: 'Alineación del texto', tipo: 'opciones', op: [['izquierda', 'Izquierda'], ['centro', 'Centro'], ['derecha', 'Derecha']] },
        { titulo: 'Imagen o animación', ayuda: 'Tu propia imagen, GIF o vídeo (PNG, JPG, GIF, WebP, MP4, WebM). Sin ninguna, se muestra el avatar o la imagen del regalo.' },
        { k: 'medio', t: 'Imagen o animación', tipo: 'medio' },
        { k: 'sonidoVideo', t: 'Que el vídeo suene', tipo: 'si', si: o => /\.(mp4|webm)$/i.test(o.medio || '') },
        { k: 'tamImagen', t: 'Tamaño de la imagen', tipo: 'rango', min: 1.5, max: 10, paso: 0.25, mostrar: v => `${v}×` },
        { titulo: 'Sonido', ayuda: 'Sonidos de serie (Kenney, CC0), generados o tus propios archivos (MP3, OGG, WAV, M4A).' },
        { k: 'sonido', t: 'Sonido', tipo: 'sonido' },
        { k: 'volumen', t: 'Volumen', tipo: 'rango', min: 0, max: 1, paso: 0.05, u: '%', mostrar: v => Math.round(v * 100) },
        { titulo: 'Por tipo de alerta', ayuda: 'Un sonido o imagen distinto para cada tipo. "Usar el general" = el de arriba.' },
        { k: 'porTipo.follow.sonido', t: 'Follow: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.follow.medio', t: 'Follow: imagen', tipo: 'medio', vacio: true },
        { k: 'porTipo.suscripcion.sonido', t: 'Suscripción: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.suscripcion.medio', t: 'Suscripción: imagen', tipo: 'medio', vacio: true },
        { k: 'porTipo.regalo_subs.sonido', t: 'Subs regalados: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.regalo_subs.medio', t: 'Subs regalados: imagen', tipo: 'medio', vacio: true },
        { k: 'porTipo.donacion.sonido', t: 'Donación: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.donacion.medio', t: 'Donación: imagen', tipo: 'medio', vacio: true },
        { k: 'porTipo.raid.sonido', t: 'Raid: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.raid.medio', t: 'Raid: imagen', tipo: 'medio', vacio: true },
        { k: 'porTipo.aviso.sonido', t: 'Canje: sonido', tipo: 'sonido', vacio: true },
        { k: 'porTipo.aviso.medio', t: 'Canje: imagen', tipo: 'medio', vacio: true },
        { titulo: 'Por recompensa de puntos', ayuda: 'Una alerta distinta para cada recompensa de Twitch o Kick. Sale aunque los canjes de puntos estén desactivados arriba. Un vídeo sin sonido elegido suena él mismo.' },
        { k: 'recompensas', t: 'Recompensas', tipo: 'recompensas' },
        { titulo: 'Textos propios', ayuda: 'Vacío = texto de la plataforma. Puedes usar {nombre}, {cantidad}, {importe} y {plataforma}.' },
        { k: 'plantillas.follow', t: 'Follow', tipo: 'texto', ejemplo: '¡{nombre} se une a la familia!' },
        { k: 'plantillas.suscripcion', t: 'Suscripción', tipo: 'texto', ejemplo: '{nombre} lleva {cantidad} meses' },
        { k: 'plantillas.regalo_subs', t: 'Subs regalados', tipo: 'texto', ejemplo: '{nombre} regala {cantidad} subs' },
        { k: 'plantillas.donacion', t: 'Donación', tipo: 'texto', ejemplo: '{nombre} dona {importe}' },
        { k: 'plantillas.raid', t: 'Raid', tipo: 'texto', ejemplo: '¡Raid de {nombre} con {cantidad}!' },
      ],
    },
    // Alertas de TikTok para escenas verticales.
    alertasTiktok: {
      seccion: 'alertasTiktok', ruta: '/alertas-tiktok', ayuda: 'En OBS: escena vertical → Fuente → Navegador → pega esta URL. Recomendado 960 × 294. Activa "Controlar audio mediante OBS" para el sonido.',
      controles: [
        { titulo: 'Qué alertas salen', abierto: true },
        { k: 'tipos.follow', t: 'Nuevos seguidores', tipo: 'si', probar: 'tiktok-follow' },
        { k: 'tipos.likes', t: 'Me gusta', tipo: 'si', probar: 'tiktok-likes' },
        { k: 'tipos.compartido', t: 'LIVE compartido', tipo: 'si', probar: 'tiktok-compartido' },
        { k: 'tipos.regalo', t: 'Regalos', tipo: 'si', probar: 'tiktok-pequeno' },
        { k: 'tipos.superfan', t: 'Super Fan', tipo: 'si', probar: 'tiktok-superfan' },
        { k: 'cadaLikes', t: 'Avisar cada tantos me gusta', tipo: 'numero', min: 10, max: 1000000 },
        { titulo: 'Tamaño de los regalos', ayuda: 'Desde cuántos diamantes un regalo es mediano o grande. Los grandes y los Super Fan llenan toda la fuente.' },
        { k: 'regaloMediano', t: 'Mediano desde (diamantes)', tipo: 'numero', min: 1, max: 100000 },
        { k: 'regaloGrande', t: 'Grande desde (diamantes)', tipo: 'numero', min: 1, max: 100000 },
        { titulo: 'Tamaño y posición', ayuda: 'Pon en OBS la fuente de navegador con este mismo tamaño.' },
        { k: 'fuenteAncho', t: 'Ancho de la fuente en OBS', tipo: 'numero', min: 100, max: 3840, u: 'px' },
        { k: 'fuenteAlto', t: 'Alto de la fuente en OBS', tipo: 'numero', min: 60, max: 2160, u: 'px' },
        { k: 'alinear', t: 'Posición', tipo: 'opciones', op: [['arriba', 'Arriba'], ['abajo', 'Abajo']] },
        { k: 'escala', t: 'Tamaño', tipo: 'rango', min: 0.4, max: 1, paso: 0.05, mostrar: v => `${Math.round(v * 100)}%` },
        { titulo: 'Aspecto' },
        { k: 'acento', t: 'Color de las pequeñas', tipo: 'color' },
        { k: 'acentoGrande', t: 'Color de las grandes', tipo: 'color' },
        { k: 'fuente', t: 'Fuente', tipo: 'lista', op: FUENTES },
        { k: 'duracion', t: 'Tiempo en pantalla', tipo: 'rango', min: 2, max: 20, paso: 1, u: 's' },
        { k: 'duracionGrande', t: 'Tiempo de las grandes', tipo: 'rango', min: 3, max: 30, paso: 1, u: 's' },
        { titulo: 'Imágenes', ayuda: 'Tus emotes, imágenes, GIF o vídeos. Sin ninguna, se muestra la imagen del regalo o el avatar.' },
        ...['medio', 'sonido'].flatMap(tipo => [
          ...(tipo === 'sonido' ? [
            { titulo: 'Sonidos', ayuda: 'Sonidos de serie (Kenney, CC0), generados o tus propios archivos (MP3, OGG, WAV, M4A).' },
            { k: 'volumen', t: 'Volumen', tipo: 'rango', min: 0, max: 1, paso: 0.05, u: '%', mostrar: v => Math.round(v * 100) },
          ] : []),
          { k: `${tipo}s.follow`, t: 'Nuevo seguidor', tipo },
          { k: `${tipo}s.likes`, t: 'Me gusta', tipo },
          { k: `${tipo}s.compartido`, t: 'LIVE compartido', tipo },
          { k: `${tipo}s.pequeno`, t: 'Regalo pequeño', tipo },
          { k: `${tipo}s.mediano`, t: 'Regalo mediano', tipo },
          { k: `${tipo}s.grande`, t: 'Regalo grande', tipo },
          { k: `${tipo}s.superfan`, t: 'Super Fan', tipo },
        ]),
      ],
    },
    // Tarjeta fija con el primero que canjea una recompensa.
    primero: {
      seccion: 'primero', ruta: '/primero', ayuda: 'En OBS: Fuente → Navegador → pega esta URL. Recomendado 344 × 88; más cuadrada, se pone en columna.',
      controles: [
        { titulo: 'El primero del directo', abierto: true, ayuda: 'Quien canjee antes que nadie la recompensa de Twitch se queda en pantalla todo el directo. Se vacía sola cuando el directo termina.' },
        { k: 'recompensa', t: 'Nombre exacto de la recompensa', tipo: 'texto', ejemplo: '¡Primero!' },
        { tipo: 'primero', t: 'Ahora en pantalla' },
        { titulo: 'Aspecto', abierto: true },
        { k: 'texto', t: 'Texto', tipo: 'texto' },
        { k: 'medio', t: 'Imagen', tipo: 'medio' },
        { k: 'acento', t: 'Color de acento', tipo: 'color' },
        { k: 'colorFondo', t: 'Color del fondo', tipo: 'color' },
        { k: 'fuente', t: 'Fuente', tipo: 'lista', op: FUENTES },
        { k: 'fuenteAncho', t: 'Ancho de la fuente en OBS', tipo: 'numero', min: 100, max: 3840, u: 'px' },
        { k: 'fuenteAlto', t: 'Alto de la fuente en OBS', tipo: 'numero', min: 60, max: 2160, u: 'px' },
      ],
    },
    // Lectura en voz alta: no es un overlay, así que no lleva URL ni vista previa.
    voz: {
      seccion: 'voz',
      ayuda: 'Lo lee esta ventana con las voces de Windows y suena por los altavoces del PC. Tu público lo oye si OBS captura el audio del escritorio.',
      controles: [
        { titulo: 'Voz', abierto: true },
        { k: 'activa', t: 'Leer en voz alta', tipo: 'si' },
        { k: 'voz', t: 'Voz', tipo: 'voz' },
        { k: 'velocidad', t: 'Velocidad', tipo: 'rango', min: 0.5, max: 2, paso: 0.05, mostrar: v => `${Math.round(v * 100) / 100}×` },
        { k: 'tono', t: 'Tono', tipo: 'rango', min: 0.5, max: 1.5, paso: 0.05, mostrar: v => `${Math.round(v * 100) / 100}×` },
        { k: 'volumen', t: 'Volumen', tipo: 'rango', min: 0, max: 1, paso: 0.05, u: '%', mostrar: v => Math.round(v * 100) },
        { titulo: 'Qué se lee', abierto: true },
        { k: 'mensajes', t: 'Mensajes del chat', tipo: 'si', probar: 'mensaje' },
        { k: 'quienes', t: 'De quién', tipo: 'opciones', op: [['todos', 'De todos'], ['subs', 'Subs, miembros, VIP y mods'], ['mods', 'Solo mods']] },
        { k: 'leerNombre', t: 'Decir quién lo escribe', tipo: 'si' },
        { k: 'eventos.donacion', t: 'Donaciones, bits, regalos y KICKs', tipo: 'si', probar: 'donacion' },
        { k: 'eventos.suscripcion', t: 'Suscripciones y miembros', tipo: 'si', probar: 'suscripcion' },
        { k: 'eventos.regalo_subs', t: 'Subs regalados', tipo: 'si', probar: 'regalo_subs' },
        { k: 'eventos.raid', t: 'Raids', tipo: 'si', probar: 'raid' },
        { k: 'eventos.follow', t: 'Follows', tipo: 'si', probar: 'follow' },
        { k: 'eventos.aviso', t: 'Canjes de puntos', tipo: 'si', probar: 'aviso' },
        { k: 'leerMensajeEventos', t: 'Leer el mensaje que acompaña a donaciones y subs', tipo: 'si' },
        { k: 'minimoUsd', t: 'Donación mínima', tipo: 'rango', min: 0, max: 50, paso: 1, mostrar: v => (v ? `${v} USD aprox.` : 'todas') },
        { titulo: 'Filtros' },
        { k: 'saltarComandos', t: 'No leer comandos (!algo)', tipo: 'si' },
        { k: 'enlaces', t: 'Enlaces', tipo: 'opciones', op: [['decir', 'Decir "enlace"'], ['quitar', 'Quitarlos']] },
        { k: 'maxLetras', t: 'Cortar a partir de', tipo: 'rango', min: 50, max: 500, paso: 10, mostrar: v => `${v} letras` },
        { k: 'cola', t: 'Mensajes en espera como máximo', tipo: 'rango', min: 1, max: 30, paso: 1, ayuda: 'Con mucho chat, los que sobran no se leen. Los eventos siempre se leen.' },
        { k: 'ignorar', t: 'No leer nunca a (separados por comas)', tipo: 'texto', ejemplo: 'nightbot, usuario_pesado' },
      ],
    },
  };
  let pestana = 'chat';

  const leerRuta = (obj, ruta) => ruta.split('.').reduce((o, k) => o?.[k], obj);
  function ponerRuta(obj, ruta, v) {
    const partes = ruta.split('.');
    const ultimo = partes.pop();
    partes.reduce((o, k) => (o[k] = o[k] || {}), obj)[ultimo] = v;
  }

  const guardados = {};
  function cambiar(seccion, ruta, v) {
    ponerRuta(datosDe(seccion), ruta, v);
    clearTimeout(guardados[seccion]);
    guardados[seccion] = setTimeout(() => guardarSeccion(seccion), 150);
  }

  // ---------- Perfiles de chat ----------

  let borrarPendiente = false;
  function dibujarPerfiles() {
    const lista = perfilesTodos();
    if (!perfilPor(perfilEd)) perfilEd = 'principal';
    // La voz es una sola: en esa pestaña no hay perfiles.
    const conPerfil = !esGlobal(PESTANAS[pestana].seccion);
    $('perfil-barra').hidden = !conPerfil;
    $('perfil-que').hidden = !conPerfil;

    const sel = $('perfil-sel');
    sel.replaceChildren(...lista.map(p => { const o = MC.el('option', p.id === 'principal' ? null : 'no-traducir', p.id === 'principal' ? MC.t('Principal') : p.nombre); o.value = p.id; return o; }));
    sel.value = perfilEd;
    sel.onchange = () => { perfilEd = sel.value; borrarPendiente = false; dibujarEditor(); };

    const actual = perfilPor(perfilEd);
    const nombre = $('perfil-nombre');
    nombre.hidden = perfilEd === 'principal';
    if (document.activeElement !== nombre) nombre.value = actual.nombre;
    nombre.onchange = async () => {
      const r = await MC.orden('perfil', { id: perfilEd, nombre: nombre.value });
      if (r?.perfiles) ponerPerfiles(r.perfiles);
      dibujarPerfiles();
      dibujarVerComo();
    };

    $('perfil-nuevo').onclick = async () => {
      const r = await MC.orden('perfil-crear', { desde: perfilEd });
      if (!r?.id) return;
      ponerPerfiles(r.perfiles);
      perfilEd = r.id;
      borrarPendiente = false;
      dibujarEditor();
      dibujarVerComo();
      $('perfil-nombre').focus();
      $('perfil-nombre').select();
    };

    // Borrar pide un segundo clic (las ventanas de confirmación no funcionan en la app de escritorio).
    const borrar = $('perfil-borrar');
    borrar.hidden = perfilEd === 'principal';
    borrar.querySelector('span').textContent = MC.t(borrarPendiente ? '¿Seguro?' : 'Borrar');
    borrar.classList.toggle('peligro', borrarPendiente);
    borrar.onclick = async () => {
      if (!borrarPendiente) { borrarPendiente = true; dibujarPerfiles(); setTimeout(() => { if (borrarPendiente) { borrarPendiente = false; dibujarPerfiles(); } }, 4000); return; }
      borrarPendiente = false;
      const r = await MC.orden('perfil-borrar', { id: perfilEd });
      if (r?.perfiles) ponerPerfiles(r.perfiles);
      if (verComo === perfilEd) verComo = '';
      perfilEd = 'principal';
      dibujarEditor();
      dibujarVerComo();
      refiltrar();
    };

    dibujarMatriz(actual);
  }

  // Qué aparece: una casilla por tipo (filas) y plataforma (columnas). Clic en el nombre de una fila
  // o en el logo de una columna marca o desmarca la fila o la columna entera.
  function dibujarMatriz(perfil) {
    const PLATS = ['twitch', 'youtube', 'tiktok', 'kick'];
    const f = perfil.filtro;
    const tabla = MC.el('table', 'matriz');
    const guardar = () => {
      clearTimeout(guardados.filtro);
      guardados.filtro = setTimeout(async () => {
        await MC.orden('perfil', { id: perfil.id, filtro: f });
        if (verComo === perfil.id) refiltrar();
      }, 150);
      dibujarMatriz(perfil);
    };
    const existe = (pl, t) => MC.EXISTE_EN[pl].includes(t);
    // También las casillas que la plataforma no envía, para que la fila o columna quede igual entera.
    const marcar = (celdas, v) => { for (const [pl, t] of celdas) f[pl][t] = v; guardar(); };
    const todasMarcadas = celdas => celdas.filter(([pl, t]) => existe(pl, t)).every(([pl, t]) => f[pl][t] !== false);

    const cab = MC.el('tr');
    cab.append(MC.el('th'));
    for (const pl of PLATS) {
      const th = MC.el('th');
      const b = MC.el('button', 'matriz-cab');
      b.type = 'button';
      b.title = MC.PLATAFORMAS[pl].nombre;
      b.append(MC.iconoPlataforma(pl));
      const col = MC.TIPOS_PERFIL.map(([t]) => [pl, t]);
      b.onclick = () => marcar(col, !todasMarcadas(col));
      th.append(b);
      cab.append(th);
    }
    tabla.append(cab);
    for (const [t, etiqueta] of MC.TIPOS_PERFIL) {
      const tr = MC.el('tr');
      const th = MC.el('th');
      const b = MC.el('button', 'matriz-fila', etiqueta);
      b.type = 'button';
      const fila = PLATS.map(pl => [pl, t]);
      b.onclick = () => marcar(fila, !todasMarcadas(fila));
      th.append(b);
      tr.append(th);
      for (const pl of PLATS) {
        const td = MC.el('td');
        if (!existe(pl, t)) {
          td.append(MC.el('span', 'no-existe', '—'));
          td.title = MC.t('Esta plataforma no lo envía');
        } else {
          const c = MC.el('input');
          c.type = 'checkbox';
          c.checked = f[pl][t] !== false;
          c.title = `${MC.PLATAFORMAS[pl].nombre} · ${MC.t(etiqueta)}`;
          c.onchange = () => { f[pl][t] = c.checked; guardar(); };
          td.append(c);
        }
        tr.append(td);
      }
      tabla.append(tr);
    }
    $('matriz').replaceChildren(tabla);
  }

  // Cambios de perfiles hechos en otra ventana: se añaden los nuevos, se quitan los borrados y se actualizan
  // nombres y filtros. La apariencia del perfil que se está editando aquí no se pisa.
  function ponerPerfiles(lista) {
    if (!config || !Array.isArray(lista)) return;
    const principal = lista.find(p => p.id === 'principal');
    if (principal) config.filtro = principal.filtro;
    const antes = new Map((config.perfiles || []).map(p => [p.id, p]));
    config.perfiles = lista.filter(p => p.id !== 'principal').map(p => {
      const local = antes.get(p.id);
      if (!local) return p;
      local.nombre = p.nombre;
      local.filtro = p.filtro;
      return local;
    });
  }

  // «Ver como» en el chat de la app: todo, o lo que muestra un perfil.
  function dibujarVerComo() {
    const sel = $('ver-como');
    const opciones = [['', MC.t('Todo')], ...perfilesTodos().map(p => [p.id, p.id === 'principal' ? MC.t('Principal') : p.nombre])];
    if (!perfilPor(verComo)) verComo = '';
    sel.replaceChildren(...opciones.map(([v, t]) => { const o = MC.el('option', v && v !== 'principal' ? 'no-traducir' : null, t); o.value = v; return o; }));
    sel.value = verComo;
    sel.onchange = () => { verComo = sel.value; refiltrar(); };
  }

  function dibujarEditor() {
    const p = PESTANAS[pestana];
    const datos = datosDe(p.seccion);
    dibujarPerfiles();
    document.querySelectorAll('[data-pestana]').forEach(b => b.classList.toggle('activo', b.dataset.pestana === pestana));
    // La pestaña Voz no es un overlay: sin URL ni vista previa.
    document.querySelector('#editor .url').hidden = !p.ruta;
    $('vista-caja').hidden = !p.ruta;
    const conPerfil = perfilEd === 'principal' ? '' : `perfil=${encodeURIComponent(perfilEd)}`;
    const url = `${window.location.origin}${p.ruta || ''}${conPerfil ? `?${conPerfil}` : ''}`;
    $('url-overlay').textContent = url;
    $('copiar').onclick = async () => {
      await navigator.clipboard.writeText(url);
      $('copiar').querySelector('span').textContent = '¡Copiada!';
      setTimeout(() => { $('copiar').querySelector('span').textContent = 'Copiar'; }, 1500);
    };
    $('ayuda-obs').textContent = p.ayuda;
    if (p.ruta) {
      const vista = `${p.ruta}?vista=1${conPerfil ? `&${conPerfil}` : ''}`;
      if ($('vista').getAttribute('src') !== vista) $('vista').src = vista;
      ajustarVista();
    }

    const form = $('form-overlay');
    form.replaceChildren();
    if (p.rapidos) {
      const caja = MC.el('div', 'rapidos');
      caja.append(MC.el('span', 'control-nombre', 'Estilos rápidos'));
      const fila = MC.el('div', 'rapidos-botones');
      for (const [nombre, valores] of p.rapidos) {
        const b = MC.el('button', null, nombre);
        b.type = 'button';
        b.onclick = () => { Object.assign(datosDe(p.seccion), valores); guardarSeccion(p.seccion); dibujarEditor(); };
        fila.append(b);
      }
      caja.append(fila);
      form.append(caja);
    }
    let destino = form;
    for (const c of p.controles) {
      if (c.titulo) {
        // Sección plegable; se recuerda cuáles abrió el usuario.
        const clave = `${pestana}:${c.titulo}`;
        const det = MC.el('details', 'grupo');
        const tocada = [...abiertos].some(k => k.startsWith(`${pestana}:`)) || cerradas.has(pestana);
        det.open = abiertos.has(clave) || (!tocada && !!c.abierto);
        det.ontoggle = () => { if (det.open) abiertos.add(clave); else { abiertos.delete(clave); cerradas.add(pestana); } };
        if (det.open) abiertos.add(clave);
        det.append(MC.el('summary', null, c.titulo));
        if (c.ayuda) det.append(MC.el('p', 'ayuda', c.ayuda));
        form.append(det);
        destino = det;
        continue;
      }
      // Controles que solo tienen sentido con cierta opción (p. ej. el color fijo de los nombres).
      if (c.si && !c.si(datos)) continue;
      if (c.tipo === 'recompensas') { destino.append(controlRecompensas(leerRuta(datos, c.k), valor => cambiar(p.seccion, c.k, valor))); continue; }
      const fila = MC.el('label', `control c-${c.tipo}`);
      const nombre = MC.el('span', 'control-nombre', c.t);
      fila.append(nombre);
      const v = c.k ? leerRuta(datos, c.k) : undefined;
      const poner = valor => cambiar(p.seccion, c.k, valor);
      if (c.tipo === 'opciones') {
        const grupo = MC.el('span', 'segmentos');
        for (const [valor, texto] of c.op) {
          const b = MC.el('button', valor === v ? 'activo' : null, texto);
          b.type = 'button';
          b.onclick = () => {
            poner(valor);
            grupo.querySelectorAll('button').forEach(x => x.classList.toggle('activo', x === b));
            if (p.controles.some(o => o.si)) dibujarEditor();
          };
          grupo.append(b);
        }
        fila.append(grupo);
      } else if (c.tipo === 'rango') {
        const etiqueta = n => { const vis = c.mostrar ? c.mostrar(n) : n; return typeof vis === 'number' && c.u ? `${vis} ${c.u}` : String(vis); };
        const vis = n => (c.invertir ? Math.round((1 - n) * 100) / 100 : n);
        const valor = MC.el('output', null, etiqueta(vis(v ?? 1)));
        const r = MC.el('input');
        Object.assign(r, { type: 'range', min: c.min, max: c.max, step: c.paso, value: vis(v ?? 1) });
        r.oninput = () => { const n = Number(r.value); valor.textContent = etiqueta(n); poner(c.invertir ? Math.round((1 - n) * 100) / 100 : n); };
        nombre.append(valor);
        fila.append(r);
        if (typeof c.ayuda === 'string') fila.append(MC.el('span', 'ayuda', c.ayuda));
      } else if (c.tipo === 'paleta') {
        // Temas de color con sus muestras.
        const lista = MC.el('span', 'paletas');
        for (const [id, tema] of Object.entries(MC.TEMAS_NOMBRES)) {
          const b = MC.el('button', `paleta${id === v ? ' activo' : ''}`);
          b.type = 'button';
          b.title = tema.nombre;
          const muestras = MC.el('span', 'muestras');
          for (const col of tema.colores) { const m = MC.el('i'); m.style.background = col; muestras.append(m); }
          b.append(muestras, MC.el('span', null, tema.nombre));
          b.onclick = () => { poner(id); lista.querySelectorAll('.paleta').forEach(x => x.classList.toggle('activo', x === b)); };
          lista.append(b);
        }
        fila.append(lista);
        if (c.ayuda) fila.append(MC.el('span', 'ayuda', c.ayuda(datos)));
      } else if (c.tipo === 'numero') {
        const n = MC.el('input');
        Object.assign(n, { type: 'number', min: c.min, max: c.max, step: 1, value: v ?? 0 });
        n.onchange = () => { const x = Math.min(Math.max(Math.round(Number(n.value) || 0), c.min), c.max); n.value = x; poner(x); ajustarVista(); };
        const caja = MC.el('span', 'numero');
        caja.append(n, MC.el('span', 'unidad', c.u || ''));
        if (c.ayuda) caja.append(MC.el('span', 'ayuda', c.ayuda));
        fila.append(caja);
      } else if (c.tipo === 'presets') {
        const g = MC.el('span', 'rapidos-botones');
        for (const [nombre, valores] of c.op) {
          const b = MC.el('button', null, nombre);
          b.type = 'button';
          b.onclick = e => { e.preventDefault(); Object.assign(datosDe(p.seccion), valores); guardarSeccion(p.seccion); dibujarEditor(); };
          g.append(b);
        }
        fila.append(g);
      } else if (c.tipo === 'anclaje') {
        const rejilla = MC.el('span', 'anclaje');
        for (const vv of ['arriba', 'centro', 'abajo']) for (const hh of ['izquierda', 'centro', 'derecha']) {
          const valor = `${vv}-${hh}`;
          const b = MC.el('button', valor === v ? 'activo' : null);
          b.type = 'button';
          b.title = valor;
          b.onclick = e => { e.preventDefault(); poner(valor); rejilla.querySelectorAll('button').forEach(x => x.classList.toggle('activo', x === b)); };
          rejilla.append(b);
        }
        fila.append(rejilla);
      } else if (c.tipo === 'color') {
        const col = MC.el('input');
        col.type = 'color';
        col.value = v || '#a56bff';
        col.oninput = () => poner(col.value);
        fila.append(col);
      } else if (c.tipo === 'lista') {
        const sel = MC.el('select');
        for (const f of c.op) {
          const [valor, texto] = Array.isArray(f) ? f : [f, f];
          const o = MC.el('option', null, texto);
          o.value = valor;
          if (!Array.isArray(f)) o.style.fontFamily = f;
          sel.append(o);
        }
        sel.value = v;
        sel.onchange = () => poner(sel.value);
        fila.append(sel);
      } else if (c.tipo === 'voz') {
        // Voces de Windows; primero las del idioma de la app.
        const sel = MC.el('select');
        const pred = MC.el('option', null, 'Predeterminada');
        pred.value = '';
        sel.append(pred);
        const voces = lectura.voces();
        const delIdioma = x => x.lang.toLowerCase().startsWith(MC.idioma);
        for (const vz of [...voces.filter(delIdioma), ...voces.filter(x => !delIdioma(x))]) {
          const o = MC.el('option', null, `${vz.name} (${vz.lang})`);
          o.value = vz.name;
          sel.append(o);
        }
        sel.value = voces.some(x => x.name === v) ? v : '';
        sel.onchange = () => poner(sel.value);
        const b = MC.el('button', 'probar', 'Probar');
        b.type = 'button';
        b.title = 'Escuchar la voz';
        b.onclick = e => { e.preventDefault(); lectura.probar(MC.idioma === 'en' ? 'Hi, this is how chat reading will sound on your stream.' : 'Hola, así sonará la lectura del chat en tu directo.'); };
        const caja = MC.el('span', 'voz-elegir');
        caja.append(sel, b);
        fila.append(caja);
        if (!voces.length) fila.append(MC.el('span', 'ayuda', 'No se encontraron voces en este equipo.'));
      } else if (c.tipo === 'sonido' || c.tipo === 'medio') {
        fila.classList.add('c-archivo');
        fila.append(controlArchivo(c, v, poner));
      } else if (c.tipo === 'primero') {
        // Quién sale ahora, con botones para quitarlo o ver una tarjeta de prueba.
        const caja = MC.el('span', 'rapidos-botones');
        const quien = MC.el('b', 'nombre');
        quien.id = 'primero-quien';
        caja.append(quien);
        for (const [texto, accion] of [['Quitar', 'primero-quitar'], ['Probar', 'primero-probar']]) {
          const b = MC.el('button', null, texto);
          b.type = 'button';
          b.onclick = e => { e.preventDefault(); MC.orden(accion); };
          caja.append(b);
        }
        fila.append(caja, MC.el('span', 'ayuda', 'Al quitarlo, el siguiente que canjee será el primero. La prueba dura 30 segundos.'));
      } else if (c.tipo === 'texto') {
        const t = MC.el('input');
        t.type = 'text';
        t.value = v || '';
        t.placeholder = c.ejemplo || '';
        t.oninput = () => poner(t.value);
        fila.append(t);
      } else {
        const ch = MC.el('input');
        ch.type = 'checkbox';
        ch.checked = !!v;
        ch.onchange = () => poner(ch.checked);
        fila.prepend(ch);
        if (c.probar) {
          const b = MC.el('button', 'probar', 'Probar');
          b.type = 'button';
          b.title = 'Envía una alerta de prueba';
          b.onclick = e => { e.preventDefault(); MC.orden('prueba', { tipo: c.probar }); };
          fila.append(b);
        }
      }
      destino.append(fila);
    }
    pintarPrimero();
  }
  let primeroActual = null;
  function pintarPrimero() { const n = $('primero-quien'); if (n) n.textContent = primeroActual?.nombre || '—'; }
  // La vista previa se dibuja al tamaño de la fuente de OBS y se reduce para caber: así se ve igual que en OBS.
  function ajustarVista() {
    const datos = config && datosDe(PESTANAS[pestana].seccion);
    if (!datos || !PESTANAS[pestana].ruta) return;
    const w = Number(datos.fuenteAncho) || (pestana === 'chat' ? 450 : 1920);
    const h = Number(datos.fuenteAlto) || (pestana === 'chat' ? 800 : 1080);
    const caja = $('vista-caja');
    const escala = Math.min(caja.clientWidth / w, 420 / h, 1);
    Object.assign($('vista').style, { width: `${w}px`, height: `${h}px`, transform: `scale(${escala})` });
    caja.style.height = `${Math.round(h * escala)}px`;
    $('vista-medida').textContent = `${w} × ${h}`;
  }
  new ResizeObserver(() => ajustarVista()).observe($('vista-caja'));
  const abiertos = new Set();

  // ---------- Sonidos y archivos propios de las alertas ----------
  const SONIDOS_SERIE = [
    ['fanfarria-8bits.ogg', 'Fanfarria 8 bits'], ['victoria-8bits.ogg', 'Victoria 8 bits'], ['steel-alegre.ogg', 'Steel drum alegre'],
    ['steel-fiesta.ogg', 'Steel drum fiesta'], ['pizzicato-1.ogg', 'Pizzicato 1'], ['pizzicato-2.ogg', 'Pizzicato 2'], ['saxo-1.ogg', 'Saxo 1'],
    ['saxo-2.ogg', 'Saxo 2'], ['golpe-1.ogg', 'Golpe 1'], ['golpe-2.ogg', 'Golpe 2'], ['subida-nivel.ogg', 'Subida de nivel'],
    ['tres-tonos.ogg', 'Tres tonos'], ['zap-ascendente.ogg', 'Zap ascendente'], ['pep.ogg', 'Pep'], ['confirmacion.wav', 'Confirmación'],
    ['cristal.wav', 'Cristal'], ['gong.wav', 'Gong'], ['aparecer.wav', 'Aparecer'],
  ];
  let biblioteca = [];
  const cargarBiblioteca = () => fetch('/api/medios').then(r => r.json()).then(l => { biblioteca = l; }).catch(() => {});

  async function subirArchivo(acepta) {
    const input = MC.el('input');
    input.type = 'file';
    input.accept = acepta;
    const archivo = await new Promise(ok => { input.onchange = () => ok(input.files[0]); input.click(); });
    if (!archivo) return null;
    const r = await fetch('/api/medios', { method: 'POST', headers: { 'X-MultiChat': '1', 'X-Nombre': encodeURIComponent(archivo.name), 'Content-Type': archivo.type || 'application/octet-stream' }, body: archivo });
    const j = await r.json();
    if (!r.ok) { alert(j.error || MC.t('No se pudo subir el archivo')); return null; }
    await cargarBiblioteca();
    return j.url;
  }

  // Lista de recompensas con alerta propia. Cada una guarda solo lo que cambia respecto a lo general.
  const recAbiertas = new Set();
  function controlRecompensas(guardadas, poner) {
    const lista = (Array.isArray(guardadas) ? guardadas : []).map(r => ({ ...r }));
    const caja = MC.el('div', 'recompensas');
    const fila = (texto, control) => { const l = MC.el('label', 'control'); l.append(MC.el('span', 'control-nombre', texto), control); return l; };
    lista.forEach((r, i) => {
      const det = MC.el('details', 'recompensa');
      det.open = recAbiertas.has(i);
      det.ontoggle = () => { if (det.open) recAbiertas.add(i); else recAbiertas.delete(i); };
      const nombre = MC.el('span', 'nombre', r.nombre || '…');
      const cab = MC.el('summary');
      const probar = MC.el('button', 'probar', 'Probar');
      probar.type = 'button';
      probar.title = 'Envía una alerta de prueba';
      probar.onclick = e => { e.preventDefault(); if (r.nombre) MC.orden('prueba', { tipo: 'aviso', recompensa: r.nombre }); };
      cab.append(nombre, probar);
      det.append(cab);
      const guardar = (k, v) => { r[k] = v; poner(lista); };
      const texto = (k, ejemplo) => {
        const t = MC.el('input');
        t.type = 'text';
        t.maxLength = 100;
        t.value = r[k] || '';
        t.placeholder = ejemplo;
        t.oninput = () => { guardar(k, t.value); if (k === 'nombre') nombre.textContent = t.value || '…'; };
        return t;
      };
      const numero = (k, max, paso, factor = 1) => {
        const t = MC.el('input');
        t.type = 'number';
        Object.assign(t, { min: 0, max, step: paso, placeholder: MC.t('general') });
        t.value = r[k] ? Math.round(r[k] * factor * 100) / 100 : '';
        t.onchange = () => guardar(k, Math.min(Math.max(Number(t.value) || 0, 0), max) / factor);
        return t;
      };
      const sitio = MC.el('select');
      for (const [v, t] of [['', 'Usar la general'], ['derecha', 'A la derecha'], ['izquierda', 'A la izquierda'], ['debajo', 'Debajo'], ['encima', 'Encima'], ['superpuesto', 'Superpuesto']]) { const o = MC.el('option', null, t); o.value = v; sitio.append(o); }
      sitio.value = r.disposicion || '';
      sitio.onchange = () => guardar('disposicion', sitio.value);
      const leer = MC.el('input');
      leer.type = 'checkbox';
      leer.checked = !!r.leer;
      leer.onchange = () => guardar('leer', leer.checked);
      const quitar = MC.el('button', null, 'Quitar');
      quitar.type = 'button';
      quitar.onclick = () => { lista.splice(i, 1); recAbiertas.clear(); poner(lista); dibujarEditor(); };
      det.append(
        fila('Nombre exacto de la recompensa', texto('nombre', 'Hidratarse')),
        fila('Imagen o animación', controlArchivo({ tipo: 'medio', vacio: true }, r.medio, v => guardar('medio', v))),
        fila('Sonido', controlArchivo({ tipo: 'sonido', vacio: true }, r.sonido, v => guardar('sonido', v))),
        fila('Texto ({nombre}, {recompensa})', texto('texto', '{nombre} canjea {recompensa}')),
        fila('Tiempo en pantalla (s)', numero('duracion', 60, 0.5)),
        fila('Volumen (%)', numero('volumen', 100, 5, 100)),
        fila('Tamaño de la imagen (×)', numero('tamImagen', 20, 0.5)),
        fila('Texto respecto a la imagen', sitio),
        fila('Leer en voz alta el texto del espectador', leer),
        quitar,
      );
      caja.append(det);
    });
    const nueva = MC.el('button', null, 'Añadir recompensa');
    nueva.type = 'button';
    nueva.onclick = () => { recAbiertas.add(lista.length); lista.push({ nombre: '' }); poner(lista); dibujarEditor(); };
    caja.append(nueva);
    return caja;
  }

  let reproduciendo = null;
  function controlArchivo(c, v, poner) {
    const caja = MC.el('span', 'archivo');
    const sel = MC.el('select');
    const op = (valor, texto, grupo = sel) => { const o = MC.el('option', null, texto); o.value = valor; grupo.append(o); };
    const grupo = nombre => { const g = MC.el('optgroup'); g.label = nombre; sel.append(g); return g; };
    if (c.tipo === 'sonido') {
      if (c.vacio) op('', 'Usar el general');
      const serie = grupo('De serie');
      for (const [a, n] of SONIDOS_SERIE) op(`/sonidos/${a}`, n, serie);
      const gen = grupo('Generados');
      op('campana', 'Campana', gen); op('moneda', 'Moneda', gen); op('suave', 'Suave', gen);
      const propios = biblioteca.filter(m => m.tipo === 'audio');
      if (propios.length) { const g = grupo('Tus sonidos'); for (const m of propios) op(m.url, m.nombre, g); }
      op('ninguno', 'Ninguno');
    } else {
      op('', c.vacio ? 'Usar la general' : 'Ninguna (avatar o regalo)');
      const propios = biblioteca.filter(m => m.tipo === 'imagen' || m.tipo === 'video');
      if (propios.length) { const g = grupo('Tus imágenes y vídeos'); for (const m of propios) op(m.url, m.nombre, g); }
    }
    // Un archivo que ya no está en la biblioteca se muestra igualmente, para no perder el valor guardado.
    if (v && ![...sel.querySelectorAll('option')].some(o => o.value === v)) op(v, `${String(v).split('/').pop()} (no encontrado)`);
    sel.value = v || (c.vacio ? '' : (c.tipo === 'sonido' ? 'ninguno' : ''));
    sel.onchange = () => { poner(sel.value); actualizarVista(); };
    caja.append(sel);

    const botones = MC.el('span', 'archivo-botones');
    if (c.tipo === 'sonido') {
      const play = MC.el('button', null, '▶');
      play.type = 'button';
      play.title = 'Escuchar (los generados se oyen con "Probar")';
      play.onclick = e => {
        e.preventDefault();
        if (!/^\/(sonidos|medios)\//.test(sel.value)) return;
        reproduciendo?.pause();
        reproduciendo = new Audio(sel.value);
        reproduciendo.volume = datosDe(pestana === 'alertasTiktok' ? pestana : 'alertas').volumen ?? 0.6;
        reproduciendo.play().catch(() => {});
      };
      botones.append(play);
    }
    const subir = MC.el('button', null, 'Subir…');
    subir.type = 'button';
    subir.onclick = async e => {
      e.preventDefault();
      const url = await subirArchivo(c.tipo === 'sonido' ? '.mp3,.ogg,.wav,.m4a,audio/*' : '.png,.jpg,.jpeg,.gif,.webp,.apng,.mp4,.webm');
      if (url) { poner(url); dibujarEditor(); }
    };
    botones.append(subir);
    caja.append(botones);

    const vista = MC.el('span', 'archivo-vista');
    function actualizarVista() {
      vista.replaceChildren();
      if (c.tipo !== 'medio' || !/^\/medios\//.test(sel.value)) return;
      const video = /\.(mp4|webm)$/i.test(sel.value);
      const m = MC.el(video ? 'video' : 'img');
      m.src = sel.value;
      if (video) { m.muted = true; m.autoplay = true; m.loop = true; m.playsInline = true; }
      vista.append(m);
    }
    actualizarVista();
    caja.append(vista);
    return caja;
  }
  cargarBiblioteca().then(() => { if (config?.alertas && pestana.startsWith('alertas')) dibujarEditor(); });
  const cerradas = new Set();

  for (const b of document.querySelectorAll('[data-pestana]')) b.onclick = () => { pestana = b.dataset.pestana; dibujarEditor(); };

  // ---------- Vista del dock ----------

  let escritorio = false;
  function aplicarDock() {
    document.documentElement.style.setProperty('--tam-dock', `${config.dock?.tamano || 15}px`);
    const lineas = Number(config.dock?.lineas ?? 3);
    document.documentElement.style.setProperty('--lineas-dock', String(lineas || 'none'));
    feed.classList.toggle('con-limite', lineas > 0);
    for (const n of feed.children) marcarCortado(n);
    ajustar();
  }
  // "ver más" solo en los mensajes que de verdad no caben.
  function marcarCortado(nodo) {
    const linea = nodo.querySelector('.linea');
    if (!linea || nodo.classList.contains('expandido')) return;
    nodo.classList.toggle('cortado', feed.classList.contains('con-limite') && linea.scrollHeight > linea.clientHeight + 2);
  }
  function dibujarAjustesDock() {
    const panel = $('panel-dock');
    panel.replaceChildren();
    const d = config.dock;
    const fila = (titulo, control) => { const l = MC.el('label', 'control'); const n = MC.el('span', 'control-nombre', titulo); l.append(n, control); return { l, n }; };
    const guardar = cambios => { Object.assign(config.dock, cambios); aplicarDock(); clearTimeout(guardados.dock); guardados.dock = setTimeout(() => MC.orden('config', { dock: config.dock }), 120); };

    // Idioma de la app (y de lo que ven los espectadores en los overlays).
    const idiomaSel = MC.el('select');
    for (const [v, n] of [['auto', 'Automático'], ['es', 'Español'], ['en', 'English']]) { const o = MC.el('option', null, n); o.value = v; idiomaSel.append(o); }
    idiomaSel.value = config.idioma || 'auto';
    idiomaSel.onchange = () => MC.orden('config', { idioma: idiomaSel.value });
    panel.append(fila('Idioma', idiomaSel).l);

    const tam = MC.el('input');
    Object.assign(tam, { type: 'range', min: 11, max: 26, step: 1, value: d.tamano });
    const t1 = fila('Tamaño de letra', tam);
    const o1 = MC.el('output', null, `${d.tamano} px`);
    t1.n.append(o1);
    tam.oninput = () => { o1.textContent = `${tam.value} px`; guardar({ tamano: Number(tam.value) }); };
    panel.append(t1.l);

    const lin = MC.el('input');
    Object.assign(lin, { type: 'range', min: 0, max: 10, step: 1, value: d.lineas ?? 3 });
    const etiquetaLineas = v => (Number(v) ? `${v} ${Number(v) === 1 ? 'línea' : 'líneas'}` : 'sin límite');
    const tl = fila('Líneas por mensaje', lin);
    const ol = MC.el('output', null, etiquetaLineas(lin.value));
    tl.n.append(ol);
    lin.oninput = () => { ol.textContent = etiquetaLineas(lin.value); guardar({ lineas: Number(lin.value) }); };
    panel.append(tl.l);
    panel.append(MC.el('p', 'ayuda', 'Los mensajes más largos se cortan; haz clic en uno para verlo entero.'));

    if (escritorio) {
      const op = MC.el('input');
      Object.assign(op, { type: 'range', min: 0, max: 0.7, step: 0.05, value: Math.round((1 - d.opacidad) * 100) / 100 });
      const t2 = fila('Transparencia de la ventana', op);
      const o2 = MC.el('output', null, `${Math.round((1 - d.opacidad) * 100)} %`);
      t2.n.append(o2);
      op.oninput = () => { o2.textContent = `${Math.round(op.value * 100)} %`; guardar({ opacidad: Math.round((1 - op.value) * 100) / 100 }); };
      panel.append(t2.l);
      const enc = MC.el('input');
      enc.type = 'checkbox';
      enc.checked = !!d.encima;
      enc.onchange = () => guardar({ encima: enc.checked });
      const l = MC.el('label', 'control c-si');
      l.append(enc, MC.el('span', 'control-nombre', 'Siempre encima (ver el chat sobre el juego)'));
      panel.append(l);
    } else {
      panel.append(MC.el('p', 'ayuda', 'En la app de escritorio también puedes hacer la ventana transparente y ponerla siempre encima.'));
    }
  }
  $('ajustes-dock').onclick = () => { const p = $('panel-dock'); p.hidden = !p.hidden; if (!p.hidden) dibujarAjustesDock(); };

  // ---------- Acerca de, ayuda, redes y actualizaciones ----------

  const REDES = [
    ['GitHub', 'https://github.com/maflatv', 'github'],
    ['YouTube', 'https://www.youtube.com/@MaflaTV', 'youtube'],
    ['Twitch', 'https://www.twitch.tv/maflatv', 'twitch'],
    ['Instagram', 'https://www.instagram.com/mafla.tv/', 'instagram'],
    ['TikTok', 'https://www.tiktok.com/@maflatv', 'tiktok'],
    ['Ko-fi', 'https://ko-fi.com/maflatv', 'kofi'],
  ];
  $('redes').replaceChildren(...REDES.map(([nombre, url, icono]) => {
    const a = MC.el('a', `boton red con-icono red-${icono}`);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.append(MC.el('i', `ico ico-marca-${icono}`), MC.el('span', null, nombre));
    return a;
  }));
  // La Ayuda en inglés va completa en una plantilla (frases largas con negritas: se lee mejor que traducida a trozos).
  $('boton-ayuda').onclick = () => {
    if (MC.idioma === 'en' && !$('dialogo-ayuda').dataset.en) {
      $('dialogo-ayuda').replaceChildren($('ayuda-en').content.cloneNode(true));
      $('dialogo-ayuda').dataset.en = '1';
      for (const b of $('dialogo-ayuda').querySelectorAll('[data-cerrar]')) b.onclick = () => $('dialogo-ayuda').close();
    }
    $('dialogo-ayuda').showModal();
  };
  $('boton-acerca').onclick = () => $('dialogo-acerca').showModal();
  for (const b of document.querySelectorAll('[data-cerrar]')) b.onclick = () => b.closest('dialog').close();
  // Clic fuera del contenido: cerrar.
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  const TEXTO_ACT = {
    buscando: () => 'Buscando actualizaciones…',
    'al-dia': () => 'Tienes la última versión.',
    disponible: e => `Hay una versión nueva: ${e.version}.`,
    descargando: e => `Descargando la versión ${e.version}… ${e.porcentaje} %`,
    lista: e => `La versión ${e.version} está lista. Se instala al reiniciar.`,
    error: e => `No se pudo comprobar: ${e.error}`,
    inactiva: () => '',
  };
  const BOTON_ACT = { disponible: ['Descargar', 'descargar'], lista: ['Reiniciar y actualizar', 'instalar'], 'al-dia': ['Buscar de nuevo', 'buscar'], error: ['Reintentar', 'buscar'], inactiva: ['Buscar actualizaciones', 'buscar'] };
  function mostrarActualizacion(e) {
    if (!e?.instalada) return;
    $('caja-actualizacion').hidden = false;
    $('texto-actualizacion').textContent = (TEXTO_ACT[e.estado] || (() => ''))(e);
    const b = BOTON_ACT[e.estado];
    $('boton-actualizacion').hidden = !b;
    if (b) { $('boton-actualizacion').textContent = b[0]; $('boton-actualizacion').onclick = () => MC.orden('actualizar', { accion: b[1] }); }
    // Aviso en la cabecera cuando hay algo que hacer.
    const aviso = $('aviso-actualizacion');
    aviso.hidden = !['disponible', 'descargando', 'lista'].includes(e.estado);
    aviso.textContent = e.estado === 'lista' ? 'Reiniciar y actualizar' : e.estado === 'descargando' ? `Descargando ${e.porcentaje} %` : `Nueva versión ${e.version}`;
    aviso.onclick = () => (e.estado === 'lista' ? MC.orden('actualizar', { accion: 'instalar' }) : $('dialogo-acerca').showModal());
  }
  fetch('/api/info').then(r => r.json()).then(i => { $('version').textContent = i.version; mostrarActualizacion(i.actualizacion); }).catch(() => {});

  // ---------- Lectura en voz alta ----------
  // El servidor decide qué se lee y manda la frase ya preparada ('decir'); aquí se pone en cola y se lee con las voces
  // de Windows. Un mensaje que se oculta o que borra un moderador sale de la cola (y se corta si se está leyendo).
  const lectura = (() => {
    const sintesis = window.speechSynthesis || null;
    const cola = [];
    let actual = null;
    let vigia = null;
    const ajustes = () => config?.voz || {};
    const voces = () => (sintesis ? sintesis.getVoices() : []);
    function vozElegida() {
      const lista = voces();
      return lista.find(x => x.name === ajustes().voz) || lista.find(x => x.lang.toLowerCase().startsWith(MC.idioma)) || null;
    }
    function hablar(texto, alTerminar, volumen) {
      const a = ajustes();
      const u = new SpeechSynthesisUtterance(texto);
      const vz = vozElegida();
      if (vz) { u.voice = vz; u.lang = vz.lang; } else u.lang = MC.idioma === 'en' ? 'en-US' : 'es-ES';
      u.rate = Number(a.velocidad) || 1;
      u.pitch = Number(a.tono) || 1;
      u.volume = volumen ?? a.volumen ?? 0.8;
      let hecho = false;
      const fin = () => { if (hecho) return; hecho = true; clearTimeout(vigia); alTerminar(); };
      u.onend = fin;
      u.onerror = fin;
      // A veces Chromium no avisa del final: se da por terminado tras un tiempo razonable para su largo.
      clearTimeout(vigia);
      vigia = setTimeout(() => { sintesis.cancel(); fin(); }, 4000 + texto.length * 120 / u.rate);
      sintesis.speak(u);
    }
    function mostrar() {
      const b = $('saltar-voz');
      b.hidden = !actual;
      b.querySelector('.cuantos').textContent = cola.length ? `+${cola.length}` : '';
      $('boton-voz').classList.toggle('activo', !!ajustes().activa);
    }
    function siguiente() {
      if (actual || !cola.length) return mostrar();
      actual = cola.shift();
      mostrar();
      hablar(actual.texto, () => { actual = null; siguiente(); }, actual.volumen);
    }
    return {
      voces,
      mostrar,
      encolar(e) {
        if (!sintesis || !(ajustes().activa || e.siempre)) return;
        // Con mucho chat no se acumula retraso: los mensajes que sobran se descartan; los eventos nunca.
        if (e.tipo === 'mensaje' && cola.filter(x => x.tipo === 'mensaje').length >= (Number(ajustes().cola) || 8)) return;
        cola.push(e);
        siguiente();
      },
      quitar(ids) {
        for (let i = cola.length - 1; i >= 0; i--) if (ids.includes(cola[i].id)) cola.splice(i, 1);
        if (actual && ids.includes(actual.id)) sintesis.cancel();
        mostrar();
      },
      saltar() { if (sintesis && actual) sintesis.cancel(); },
      vaciar() { cola.length = 0; if (sintesis && actual) sintesis.cancel(); mostrar(); },
      probar(texto) {
        if (!sintesis) { alert(MC.t('Este navegador no puede leer en voz alta.')); return; }
        cola.length = 0;
        sintesis.cancel();
        actual = { id: 'prueba-voz', tipo: 'prueba', texto };
        mostrar();
        hablar(texto, () => { actual = null; siguiente(); });
      },
    };
  })();
  if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = () => { if (pestana === 'voz' && config?.voz) dibujarEditor(); };
  $('saltar-voz').onclick = () => lectura.saltar();
  // Activar o silenciar desde la cabecera (se guarda). Al silenciar se corta lo que esté sonando.
  $('boton-voz').onclick = () => {
    if (!config?.voz) return;
    config.voz.activa = !config.voz.activa;
    if (!config.voz.activa) lectura.vaciar();
    lectura.mostrar();
    MC.orden('config', { voz: config.voz });
    if (pestana === 'voz') dibujarEditor();
  };

  // ---------- Conexión con el servidor ----------

  MC.conectar({
    abierta() { $('servidor').textContent = 'En marcha'; $('servidor').className = 'chip ok'; },
    caida() { $('servidor').textContent = 'Sin conexión con la app'; $('servidor').className = 'chip mal'; },
    inicio(e) {
      config = { ...(config || {}), overlay: e.overlay, alertas: e.alertas, alertasTiktok: e.alertasTiktok };
      primeroActual = e.primero?.actual || null;
      conexiones = e.conexiones;
      escritorio = !!e.escritorio;
      if (e.pruebaAuto) mostrarAuto(e.pruebaAuto);
      fetch('/api/config').then(r => r.json()).then(c => { config = c; aplicarDock(); dibujarCuentas(); dibujarEditor(); dibujarVerComo(); lectura.mostrar(); });
      feed.replaceChildren();
      for (const m of e.historial) anadir(m, { animar: false });
      marcarOcultos(e.ocultos);
      marcarDestacado(e.destacado);
      $('vacio').hidden = e.historial.length > 0;
    },
    mensaje(e) { anadir(e.m); },
    hueco(e) { anadirHueco(e); },
    borrar(e) { marcarOcultos(e.ids); lectura.quitar(e.ids); },
    decir(e) { lectura.encolar(e); },
    voz(e) {
      if (!config) return;
      config.voz = e.voz;
      if (!e.voz.activa) lectura.vaciar();
      lectura.mostrar();
    },
    destacar(e) { marcarDestacado(e.m); },
    primero(e) { primeroActual = e.primero.actual; pintarPrimero(); },
    perfiles(e) {
      if (!config) return;
      ponerPerfiles(e.perfiles);
      dibujarPerfiles();
      dibujarVerComo();
      if (verComo) refiltrar();
    },
    conexiones(e) {
      const antes = firmaConexiones(conexiones);
      conexiones = e.lista;
      if (!config?.cuentas) return;
      if (firmaConexiones(conexiones) !== antes) dibujarCuentas();
      else pintarEspectadores();
    },
    // Tras iniciar o cerrar sesión con Kick en otra pestaña.
    cuentas() {
      fetch('/api/config').then(r => r.json()).then(c => {
        config = c;
        // Este aviso llega al terminar cualquier inicio de sesión por código (bien o mal).
        codigoTwitch = null;
        codigoYouTube = null;
        dibujarCuentas();
      });
    },
    aviso(e) { codigoTwitch = null; codigoYouTube = null; alert(MC.t(e.texto)); },
    'prueba-auto'(e) { mostrarAuto(e); },
    actualizacion(e) { mostrarActualizacion(e); },
  }, { lector: true });
})();
