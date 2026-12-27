// Servidor local de MTv MultiChat. Solo escucha en este PC (127.0.0.1): OBS y el dock cargan
// http://localhost:7390 y reciben los mensajes en tiempo real por Server-Sent Events, sin pasar por Internet.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Bus } = require('./lib/bus.js');
const { Config } = require('./lib/config.js');
const { Twitch } = require('./lib/conectores/twitch.js');
const { YouTube } = require('./lib/conectores/youtube.js');
const { Conector } = require('./lib/conectores/base.js');
const kick = require('./lib/conectores/kick.js');
const twitchCuenta = require('./lib/conectores/twitch-cuenta.js');
const moderacion = require('./lib/moderacion.js');
const { mensajePrueba, pruebaTiktok, PruebaAuto } = require('./lib/prueba.js');
const { Medios } = require('./lib/medios.js');
const { Sesion } = require('./lib/sesion.js');
const { Primero } = require('./lib/primero.js');
const { RegalosTikTok } = require('./lib/regalos-tiktok.js');
const { fraseParaLeer, fraseDeRecompensa } = require('./lib/voz.js');
const { VERSION } = require('./lib/runtime.js');
const I18N = require('./app/i18n.js');

const PUERTO = Number(process.env.PORT) || 7390;
const APP = path.join(__dirname, 'app');
const TIPOS_MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
// El modo ventana de Kick solo existe dentro de la app de escritorio, que pasa su clase en `extras`.
const soloEscritorio = plataforma => class extends Conector {
  constructor(bus, opciones) { super(bus, plataforma, opciones); }
  conectar() { this.fallo('Este modo solo funciona en la app de escritorio'); }
};

// extras (desktop/main.js): KickVentana, TikTokVentana y abrirLoginTikTok().
function crearServidor({ datos = path.join(__dirname, 'userdata'), extras = {} } = {}) {
  const bus = new Bus();
  const config = new Config(path.join(datos, 'config.json'));
  // Sonidos e imágenes propios para las alertas (userdata/medios). Los sonidos de serie van en app/sonidos.
  const medios = new Medios(path.join(datos, 'medios'));
  const conectores = {};
  const clientes = new Set();

  const enviar = (res, evento) => res.write(`data: ${JSON.stringify(evento)}\n\n`);
  let numero = 0; // número del último evento enviado: con él, eventos.js descarta los que ya venían en el estado inicial
  const difundir = evento => { numero++; for (const c of clientes) { c.write(`id: ${numero}\n`); enviar(c, evento); } };
  const estadoConexiones = () => Object.values(conectores).map(c => c.estado);

  bus.on('evento', difundir);

  // Estadísticas del directo para los paneles de OBS (/panel). Los cambios se agrupan: como mucho 2 avisos por segundo.
  const sesion = new Sesion({ archivo: path.join(datos, 'sesion.json') });
  const regalosTiktok = new RegalosTikTok({ archivo: path.join(datos, 'regalos-tiktok.json') });
  const nombrarRegalo = (id, original) => regalosTiktok.nombre(id, original, idioma());
  const fotoSesion = () => ({ ...sesion.snapshot({ meta: config.datos.panel.meta, conexiones: estadoConexiones(), top: config.datos.panel.top }), usdPorDiamante: config.datos.panel.usdPorDiamante });
  let avisoSesion = null;
  const avisarSesion = () => {
    if (avisoSesion) return;
    avisoSesion = setTimeout(() => { avisoSesion = null; difundir({ ev: 'sesion', sesion: fotoSesion() }); }, 500);
    avisoSesion.unref?.();
  };
  bus.on('evento', e => { if (e.ev === 'mensaje' ? sesion.registrar(e.m) : e.ev === 'social' && sesion.social(e)) avisarSesion(); });
  bus.on('conexion', () => { if (sesion.muestrear(estadoConexiones())) avisarSesion(); });
  const muestreo = setInterval(() => { if (sesion.muestrear(estadoConexiones())) avisarSesion(); }, 10_000);
  muestreo.unref?.();

  // Tarjeta «Primero» (/primero): quién canjeó antes que nadie en este directo.
  const fotoPrimero = () => ({ config: config.datos.primero, actual: primero.actual() });
  const difundirPrimero = () => difundir({ ev: 'primero', primero: fotoPrimero() });
  const primero = new Primero({ archivo: path.join(datos, 'primero.json'), recompensa: () => config.datos.primero.recompensa, avisar: difundirPrimero });
  bus.on('evento', e => { if (e.ev === 'mensaje') primero.registrar(e.m); });
  bus.on('directo', d => primero.directo(d));

  // Lectura en voz alta: la hace una sola página (si no, se oiría dos veces). Se prefiere la ventana de la app
  // de escritorio; si no está, el dock abierto hace más tiempo (navegador o panel de OBS).
  const lectores = new Map(); // res → { escritorio, desde }
  const lector = () => [...lectores].sort(([, a], [, b]) => (b.escritorio - a.escritorio) || (a.desde - b.desde))[0]?.[0] || null;
  const recompensasTodas = () => [config.datos.alertas, ...config.perfiles().map(p => p.alertas)].flatMap(a => a?.recompensas || []);
  bus.on('evento', e => {
    if (e.ev !== 'mensaje') return;
    const res = lector();
    if (!res) return;
    const op = { idioma: idioma(), overlay: config.datos.overlay };
    const propia = fraseDeRecompensa(e.m, config.datos.voz, recompensasTodas(), op);
    if (propia) return enviar(res, { ev: 'decir', id: e.m.id, tipo: e.m.tipo, ...propia, siempre: true });
    const texto = fraseParaLeer(e.m, config.datos.voz, op);
    if (texto) enviar(res, { ev: 'decir', id: e.m.id, tipo: e.m.tipo, texto });
  });
  const pruebaAuto = new PruebaAuto(tipo => bus.mensaje(mensajePrueba(tipo, idioma())));
  // Actualizaciones (solo en la app de escritorio instalada): cada cambio de estado llega al dock.
  if (extras.actualizacion) extras.actualizacion.alCambiar = estado => difundir({ ev: 'actualizacion', ...estado });
  // Idioma de la interfaz y de los overlays: el elegido o, en automático, el del sistema.
  const idioma = () => I18N.resolver(config.datos.idioma, extras.idiomaSistema || Intl.DateTimeFormat().resolvedOptions().locale);
  const T = texto => I18N.traducir(texto, idioma());
  const info = () => ({ version: VERSION, escritorio: !!extras.ajustarVentana, actualizacion: extras.actualizacion?.estado() || null });
  bus.on('conexion', () => difundir({ ev: 'conexiones', lista: estadoConexiones() }));
  const difundirPerfiles = () => difundir({ ev: 'perfiles', perfiles: config.perfiles() });

  // La sesión de Kick se lee y se guarda aparte: renovar el token no debe reiniciar la conexión.
  const ctxKick = {
    sesion: () => config.datos.cuentas.kick.sesion,
    guardarSesion: sesion => config.cambiar({ cuentas: { kick: { sesion } } }),
  };
  const twitchClientId = () => config.datos.cuentas.twitch.clientId || twitchCuenta.CLIENT_ID_POR_DEFECTO;
  const ctxTwitch = {
    sesion: () => config.datos.cuentas.twitch.sesion,
    guardarSesion: sesion => config.cambiar({ cuentas: { twitch: { sesion } } }),
    clientId: twitchClientId,
  };
  const ctxYouTube = {
    sesion: () => config.datos.cuentas.youtube.sesion,
    guardarSesion: sesion => config.cambiar({ cuentas: { youtube: { sesion } } }),
    credenciales: () => ({ clientId: config.datos.cuentas.youtube.clientId, clientSecret: config.datos.cuentas.youtube.clientSecret }),
  };
  const CONECTORES = {
    twitch: cuenta => new Twitch(bus, cuenta, ctxTwitch),
    youtube: cuenta => new YouTube(bus, cuenta, ctxYouTube),
    tiktok: cuenta => new (extras.TikTokVentana || soloEscritorio('tiktok'))(bus, cuenta, { regalos: regalosTiktok, idioma }),
    kick: cuenta => (cuenta.modo === 'ventana'
      ? new (extras.KickVentana || soloEscritorio('kick'))(bus, cuenta)
      : new kick.KickOficial(bus, { ...cuenta, puente: cuenta.puente || kick.PUENTE_POR_DEFECTO }, ctxKick)),
  };
  const sinSesion = c => JSON.stringify({ ...c, sesion: undefined, puente: c.puente || kick.PUENTE_POR_DEFECTO });

  // Arranca, para o reinicia cada conector según la configuración guardada.
  function aplicarCuentas() {
    for (const [plataforma, nuevo] of Object.entries(CONECTORES)) {
      const cuenta = config.datos.cuentas[plataforma] || {};
      const actual = conectores[plataforma];
      const igual = actual && sinSesion(actual.opciones) === sinSesion(cuenta);
      if (actual && igual && actual.activo === !!cuenta.activa) continue;
      if (actual) { actual.detener(); delete conectores[plataforma]; }
      if (cuenta.activa) { conectores[plataforma] = nuevo(cuenta); conectores[plataforma].iniciar(); }
    }
    difundir({ ev: 'conexiones', lista: estadoConexiones() });
  }

  const json = (res, codigo, cuerpo) => { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(cuerpo)); };

  function leerCuerpo(req) {
    return new Promise((ok, mal) => {
      let s = '';
      req.on('data', c => { s += c; if (s.length > 1e6) { mal(new Error('demasiado grande')); req.destroy(); } });
      req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { mal(e); } });
    });
  }

  function leerBinario(req, maximo) {
    return new Promise((ok, mal) => {
      const trozos = [];
      let total = 0;
      req.on('data', c => { total += c.length; if (total > maximo) { mal(new Error('El archivo pesa más de 50 MB')); req.destroy(); } else trozos.push(c); });
      req.on('end', () => ok(Buffer.concat(trozos)));
      req.on('error', mal);
    });
  }

  const acciones = {
    async actualizar({ accion }) { return extras.actualizacion ? extras.actualizacion.accion(accion) : null; },
    async 'medios-borrar'({ url }) { medios.borrar(String(url || '').replace(/^\/medios\//, '')); return medios.lista(); },
    // Guardar cambios de cuentas u overlay desde el dock.
    async config(cuerpo) {
      // Los tokens solo los escribe el servidor (inicio de sesión), nunca una página.
      for (const c of Object.values(cuerpo.cuentas || {})) if (c) delete c.sesion;
      config.cambiar(cuerpo);
      if (cuerpo.cuentas) aplicarCuentas();
      if (cuerpo.overlay) difundir({ ev: 'overlay', overlay: config.datos.overlay });
      if (cuerpo.alertas) difundir({ ev: 'alertas', alertas: config.datos.alertas });
      if (cuerpo.alertasTiktok) difundir({ ev: 'alertasTiktok', alertasTiktok: config.datos.alertasTiktok });
      if (cuerpo.primero) difundirPrimero();
      if (cuerpo.overlay || cuerpo.alertas || cuerpo.filtro) difundirPerfiles();
      if (cuerpo.voz) difundir({ ev: 'voz', voz: config.datos.voz });
      if (cuerpo.dock) extras.ajustarVentana?.(config.datos.dock);
      // Cambio de idioma: las páginas se recargan para aplicarlo.
      if ('idioma' in cuerpo) difundir({ ev: 'idioma', idioma: idioma() });
      return config.publica();
    },
    async 'primero-quitar'() { primero.quitar(); return fotoPrimero(); },
    async 'primero-probar'() { primero.probar('LunaPixel'); return fotoPrimero(); },
    // Perfiles de chat: cada overlay y cada fuente de alertas elige el suyo con ?perfil=<id>.
    async perfil({ id, nombre, overlay, alertas, filtro }) {
      config.cambiarPerfil(String(id || ''), { nombre, overlay, alertas, filtro });
      if (id === 'principal' && overlay) difundir({ ev: 'overlay', overlay: config.datos.overlay });
      if (id === 'principal' && alertas) difundir({ ev: 'alertas', alertas: config.datos.alertas });
      difundirPerfiles();
      return { perfiles: config.perfiles() };
    },
    async 'perfil-crear'({ nombre, desde }) {
      const id = config.crearPerfil({ nombre, desde });
      difundirPerfiles();
      return { id, perfiles: config.perfiles() };
    },
    async 'perfil-borrar'({ id }) {
      config.borrarPerfil(String(id || ''));
      difundirPerfiles();
      return { perfiles: config.perfiles() };
    },
    async 'tiktok-login'() {
      if (!extras.abrirLoginTikTok) throw new Error('Solo en la app de escritorio');
      extras.abrirLoginTikTok();
      return { ok: true };
    },
    // Herramienta temporal: abre tu directo de TikTok con tu sesión y anota las llamadas de red al moderar.
    async 'tiktok-descubrir'() {
      if (!extras.descubrirTikTok) throw new Error('Solo en la app de escritorio');
      const canal = config.datos.cuentas.tiktok.canal;
      if (!canal) throw new Error('Escribe antes tu usuario de TikTok');
      return { archivo: extras.descubrirTikTok(canal) };
    },
    // Inicio de sesión en Twitch por código: devuelve el código para mostrarlo y espera la confirmación aparte.
    async 'twitch-login'() {
      const clientId = twitchClientId();
      if (!clientId) throw new Error('Falta el Client ID de la aplicación de Twitch');
      const codigo = await twitchCuenta.pedirCodigo(clientId);
      const intento = {};
      loginTwitch = intento;
      twitchCuenta.esperarConfirmacion(clientId, codigo, { cancelado: () => loginTwitch !== intento }).then(async sesion => {
        const yo = (await twitchCuenta.pedir('https://api.twitch.tv/helix/users', { headers: { 'Client-Id': clientId, Authorization: `Bearer ${sesion.access_token}` } }).catch(() => null))?.cuerpo?.data?.[0] || {};
        config.cambiar({ cuentas: { twitch: { sesion: { ...sesion, user_id: yo.id || null }, usuario: yo.display_name || yo.login || '' } } });
        // Reinicia la conexión para cargar avatares, insignias, follows y canjes.
        conectores.twitch?.detener();
        delete conectores.twitch;
        aplicarCuentas();
      }).catch(e => { if (loginTwitch === intento) difundir({ ev: 'aviso', texto: `Twitch: ${e.message}` }); }).finally(() => {
        if (loginTwitch === intento) loginTwitch = null;
        difundir({ ev: 'cuentas' });
      });
      return { codigo: codigo.user_code, url: codigo.verification_uri, caduca: Number(codigo.expires_in || 1800) };
    },
    async 'twitch-cancelar'() { loginTwitch = null; return { ok: true }; },
    async 'twitch-salir'() {
      config.cambiar({ cuentas: { twitch: { sesion: null, usuario: '' } } });
      conectores.twitch?.detener();
      delete conectores.twitch;
      aplicarCuentas();
      difundir({ ev: 'cuentas' });
      return config.publica();
    },
    // Inicio de sesión de Google (solo para moderar el chat de YouTube), por código como el de Twitch.
    async 'youtube-login'() {
      const cred = ctxYouTube.credenciales();
      if (!cred.clientId) throw new Error('Falta el ID de cliente de Google');
      const codigo = await moderacion.youtubePedirCodigo(cred.clientId);
      const intento = {};
      loginYouTube = intento;
      moderacion.youtubeEsperar(cred, codigo, { cancelado: () => loginYouTube !== intento }).then(sesion => {
        config.cambiar({ cuentas: { youtube: { sesion } } });
      }).catch(e => { if (loginYouTube === intento) difundir({ ev: 'aviso', texto: `YouTube: ${e.message}` }); }).finally(() => {
        if (loginYouTube === intento) loginYouTube = null;
        difundir({ ev: 'cuentas' });
      });
      return { codigo: codigo.user_code, url: codigo.verification_url || 'https://www.google.com/device', caduca: Number(codigo.expires_in || 1800) };
    },
    async 'youtube-cancelar'() { loginYouTube = null; return { ok: true }; },
    async 'youtube-salir'() {
      config.cambiar({ cuentas: { youtube: { sesion: null, usuario: '' } } });
      difundir({ ev: 'cuentas' });
      return config.publica();
    },
    // Moderar un mensaje del dock: borrar, expulsar un rato o banear. Se hace con la cuenta de esa plataforma.
    async moderar({ accion, m, segundos }) {
      if (!moderacion.ACCIONES.includes(accion)) throw new Error('Acción desconocida');
      if (!m?.plataforma || !m.id) throw new Error('Mensaje no válido');
      if (accion !== 'borrar' && !m.autor?.id) throw new Error('Este mensaje no dice quién lo escribió');
      const conector = conectores[m.plataforma];
      if (!conector?.moderar) throw new Error(`No se puede moderar ${m.plataforma} desde aquí`);
      const s = accion === 'expulsar' ? Math.min(Math.max(Math.round(Number(segundos) || 600), 1), 1209600) : 0;
      await conector.moderar({ accion, m, segundos: s });
      // El mensaje o el autor desaparecen también del dock y del overlay sin esperar a que la plataforma avise.
      if (accion === 'borrar') bus.borrar({ ids: [m.id] });
      else bus.borrar({ plataforma: m.plataforma, autorId: m.autor.id });
      return { ok: true };
    },
    async 'kick-salir'() {
      config.cambiar({ cuentas: { kick: { sesion: null, usuario: '', activa: false } } });
      aplicarCuentas();
      difundir({ ev: 'cuentas' });
      return config.publica();
    },
    // Paneles de OBS: empezar un directo nuevo (a cero) y configurar la meta.
    async 'sesion-reiniciar'() { sesion.reiniciar(); difundir({ ev: 'sesion', sesion: fotoSesion() }); return { ok: true }; },
    async 'panel-config'({ meta, top, usdPorDiamante }) {
      const cambios = {};
      if (meta && typeof meta === 'object') {
        const tipos = ['seguidores', 'monedas', 'usd', 'subs', 'espectadores'];
        cambios.meta = {
          activa: !!meta.activa,
          tipo: tipos.includes(meta.tipo) ? meta.tipo : 'seguidores',
          objetivo: Math.max(1, Math.min(1e9, Number(meta.objetivo) || 1)),
          base: Math.max(0, Math.min(1e9, Number(meta.base) || 0)),
          titulo: String(meta.titulo || '').slice(0, 60),
        };
      }
      if (top != null) cambios.top = Math.max(3, Math.min(20, Math.round(Number(top)) || 10));
      if (usdPorDiamante != null) cambios.usdPorDiamante = Math.max(0, Math.min(0.05, Number(usdPorDiamante) || 0));
      config.cambiar({ panel: cambios });
      difundir({ ev: 'sesion', sesion: fotoSesion() });
      return config.datos.panel;
    },
    async destacar({ id }) { bus.destacar(id || null); return { ok: true }; },
    async ocultar({ id }) { bus.borrar({ ids: [id] }); return { ok: true }; },
    async prueba({ tipo, recompensa }) {
      const t = pruebaTiktok(String(tipo || ''), idioma(), nombrarRegalo);
      if (t?.social) { bus.social(t.social); return { ok: true }; }
      if (t) { bus.mensaje(t.mensaje); return { ok: true }; }
      bus.mensaje(mensajePrueba(tipo, idioma(), String(recompensa || '').slice(0, 100), recompensasTodas().some(r => r?.leer && r.nombre === recompensa)));
      return { ok: true };
    },
    // Envío automático: mensajes cada X s y eventos cada Y s (0 = sin eventos). No se guarda: es solo para probar.
    async 'prueba-auto'({ activo, mensajes, eventos }) {
      pruebaAuto.configurar({ activo: !!activo, mensajes: Number(mensajes), eventos: Number(eventos) });
      difundir({ ev: 'prueba-auto', ...pruebaAuto.estado });
      return pruebaAuto.estado;
    },
    async reconectar({ plataforma }) { const c = conectores[plataforma]; if (c) { c.detener(); c.iniciar(); } return { ok: true }; },
  };

  // ---------- Inicio de sesión con Kick ----------
  // La app genera el PKCE; el puente solo canjea el código con el secreto de la aplicación de Kick.
  const pendientes = new Map();
  let loginTwitch = null;
  let loginYouTube = null;
  const pagina = (res, codigo, titulo, texto) => {
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    res.writeHead(codigo, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    titulo = T(titulo);
    texto = T(texto);
    res.end(`<!doctype html><meta charset="utf-8"><title>MTv MultiChat</title><body style="font:16px system-ui;background:#121018;color:#ece8f5;display:grid;place-content:center;height:90vh;text-align:center"><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>`);
  };

  async function kickLogin(res, url, req) {
    const puente = kick.limpiarPuente(config.datos.cuentas.kick.puente || kick.PUENTE_POR_DEFECTO);
    if (!puente) return pagina(res, 400, 'Falta el servidor puente', 'Indica la dirección del puente de Kick en el dock.');
    const r = await kick.pedirJson(`${puente}/config`).catch(() => null);
    if (!r?.ok || !r.cuerpo?.client_id) return pagina(res, 502, 'El servidor puente no responde', 'Comprueba su dirección o vuelve a intentarlo en un momento.');
    const { verificador, reto } = kick.nuevoPkce();
    const puerto = Number((req.headers.host || '').split(':')[1]) || PUERTO;
    const estado = `${crypto.randomBytes(16).toString('hex')}.${puerto}`;
    for (const [k, v] of pendientes) if (Date.now() - v.creado > 10 * 60_000) pendientes.delete(k);
    pendientes.set(estado, { verificador, puente, creado: Date.now() });
    res.writeHead(302, { Location: kick.urlAutorizar({ clientId: r.cuerpo.client_id, redirectUri: r.cuerpo.redirect_uri, reto, estado }) });
    res.end();
  }

  async function kickCallback(res, url) {
    const estado = url.searchParams.get('state') || '';
    const p = pendientes.get(estado);
    pendientes.delete(estado);
    if (!p) return pagina(res, 400, 'Inicio de sesión caducado', 'Vuelve a pulsar «Iniciar sesión con Kick» en el dock.');
    if (url.searchParams.get('error')) return pagina(res, 400, 'Kick canceló el inicio de sesión', url.searchParams.get('error_description') || url.searchParams.get('error'));
    const t = await kick.pedirJson(`${p.puente}/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: url.searchParams.get('code'), code_verifier: p.verificador }) }).catch(() => null);
    if (!t?.ok || !t.cuerpo?.access_token) return pagina(res, 502, 'No se pudo completar el inicio de sesión', 'El servidor puente o Kick no respondieron bien. Vuelve a intentarlo.');
    const u = await kick.pedirJson(`${kick.API}/users`, { headers: { Authorization: `Bearer ${t.cuerpo.access_token}` } }).catch(() => null);
    const yo = u?.cuerpo?.data?.[0] || {};
    config.cambiar({ cuentas: { kick: {
      modo: 'oficial', activa: true, usuario: yo.name || '',
      sesion: { access_token: t.cuerpo.access_token, refresh_token: t.cuerpo.refresh_token, expira: Date.now() + Number(t.cuerpo.expires_in || 3600) * 1000, user_id: yo.user_id ?? null, moderacion: true },
    } } });
    aplicarCuentas();
    difundir({ ev: 'cuentas' });
    return pagina(res, 200, `Sesión iniciada${yo.name ? ` como ${yo.name}` : ''}`, 'Ya puedes cerrar esta pestaña y volver a MTv MultiChat.');
  }

  const estadoInicial = () => ({ ev: 'inicio', ...bus.estado(), overlay: config.datos.overlay, alertas: config.datos.alertas, alertasTiktok: config.datos.alertasTiktok, primero: fotoPrimero(), perfiles: config.perfiles(), voz: config.datos.voz, conexiones: estadoConexiones(), sesion: fotoSesion(), escritorio: !!extras.ajustarVentana, pruebaAuto: pruebaAuto.estado, idioma: idioma(), idiomaElegido: config.datos.idioma });

  const servidor = http.createServer(async (req, res) => {
    // Protección contra webs que intenten hablar con el servidor desde el navegador (DNS rebinding):
    // solo se aceptan peticiones dirigidas a localhost.
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) { res.writeHead(403); return res.end(); }
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/eventos') {
      // Los archivos locales de OBS se cargan con el origen «http://absolute», que ninguna web puede tener:
      // así un overlay propio (p. ej. el slider de redes) recibe los eventos sin abrir el chat a otras páginas.
      const deObs = req.headers.origin === 'http://absolute' ? { 'Access-Control-Allow-Origin': 'http://absolute' } : {};
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...deObs });
      res.write('retry: 2000\n\n');
      enviar(res, estadoInicial());
      clientes.add(res);
      if (url.searchParams.get('lector') === '1') lectores.set(res, { escritorio: /Electron\//.test(req.headers['user-agent'] || '') ? 1 : 0, desde: Date.now() });
      const latido = setInterval(() => res.write(': latido\n\n'), 20_000);
      req.on('close', () => { clearInterval(latido); clientes.delete(res); lectores.delete(res); });
      return;
    }
    if (url.pathname === '/api/estado' && req.method === 'GET') return json(res, 200, { n: numero, inicio: estadoInicial() });
    if (url.pathname === '/api/config' && req.method === 'GET') return json(res, 200, config.publica());
    if (url.pathname === '/api/medios' && req.method === 'GET') return json(res, 200, medios.lista());
    if (url.pathname === '/api/info') return json(res, 200, info());
    // Subida de un archivo: el cuerpo es el archivo tal cual y el nombre va en X-Nombre.
    if (url.pathname === '/api/medios' && req.method === 'POST') {
      if (req.headers['x-multichat'] !== '1') return json(res, 403, { error: 'prohibido' });
      try {
        const datos = await leerBinario(req, 50 * 1024 * 1024 + 1);
        return json(res, 200, medios.guardar(decodeURIComponent(String(req.headers['x-nombre'] || '')), datos));
      } catch (e) { return json(res, 400, { error: T(e.message) }); }
    }
    if (url.pathname.startsWith('/medios/')) {
      const ruta = medios.ruta(decodeURIComponent(url.pathname.slice(8)));
      if (!ruta) { res.writeHead(404); return res.end(); }
      // Con rangos (206): Chromium y OBS los piden para reproducir, repetir y saltar en vídeos y audios.
      const total = fs.statSync(ruta).size;
      const cabeceras = { 'Content-Type': medios.mime(ruta), 'Cache-Control': 'max-age=3600', 'Accept-Ranges': 'bytes' };
      const rango = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (rango && (rango[1] || rango[2])) {
        const ini = rango[1] ? Number(rango[1]) : Math.max(0, total - Number(rango[2]));
        const fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), total - 1) : total - 1;
        if (ini >= total || ini > fin) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
        res.writeHead(206, { ...cabeceras, 'Content-Range': `bytes ${ini}-${fin}/${total}`, 'Content-Length': fin - ini + 1 });
        return fs.createReadStream(ruta, { start: ini, end: fin }).pipe(res);
      }
      res.writeHead(200, { ...cabeceras, 'Content-Length': total });
      return fs.createReadStream(ruta).pipe(res);
    }
    if (url.pathname === '/kick/login') return kickLogin(res, url, req);
    if (url.pathname === '/kick/callback') return kickCallback(res, url);
    if (url.pathname.startsWith('/api/') && req.method === 'POST') {
      // Una cabecera propia obliga al navegador a pedir permiso (CORS) antes de enviar desde otra web,
      // y ese permiso nunca se concede: solo el dock puede mandar órdenes.
      if (req.headers['x-multichat'] !== '1') return json(res, 403, { error: 'prohibido' });
      const accion = acciones[url.pathname.slice(5)];
      if (!accion) return json(res, 404, { error: 'no existe' });
      try { return json(res, 200, await accion(await leerCuerpo(req))); } catch (e) { return json(res, 400, { error: T(e.message) }); }
    }

    // Archivos de la interfaz. /overlay y /dock sin extensión, para que la URL de OBS sea corta.
    const nombre = { '/': '/dock.html', '/dock': '/dock.html', '/overlay': '/overlay.html', '/alertas': '/alertas.html', '/espectadores': '/espectadores.html', '/panel': '/panel.html', '/alertas-tiktok': '/alertas-tiktok.html', '/primero': '/primero.html' }[url.pathname] || url.pathname;
    const archivo = path.normalize(path.join(APP, nombre));
    if (!archivo.startsWith(APP + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(archivo, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('No encontrado'); }
      res.writeHead(200, { 'Content-Type': TIPOS_MIME[path.extname(archivo)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  });

  return {
    bus, config, servidor,
    escuchar(puerto = PUERTO) {
      return new Promise((ok, mal) => {
        servidor.once('error', mal);
        servidor.listen(puerto, '127.0.0.1', () => { aplicarCuentas(); ok(servidor.address().port); });
      });
    },
    cerrar() {
      pruebaAuto.configurar({ activo: false });
      clearInterval(muestreo);
      clearTimeout(avisoSesion);
      sesion.cerrar();
      for (const c of Object.values(conectores)) c.detener();
      for (const c of clientes) c.end();
      servidor.close();
    },
  };
}

if (require.main === module) {
  const app = crearServidor();
  app.escuchar().then(puerto => {
    console.log(`MTv MultiChat en marcha`);
    console.log(`  Dock:    http://localhost:${puerto}/dock`);
    console.log(`  Overlay: http://localhost:${puerto}/overlay  (fuente de navegador en OBS)`);
  }).catch(e => {
    console.error(e.code === 'EADDRINUSE' ? `El puerto ${PUERTO} ya está en uso: ¿MTv MultiChat ya está abierto?` : e.message);
    process.exit(1);
  });
}

module.exports = { crearServidor };
