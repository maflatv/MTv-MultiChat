// TikTok (solo en la app de escritorio, necesita Electron).
// Abre el directo en una ventana oculta de Chromium, un navegador real, y lee los mensajes que la
// propia página recibe (por WebSocket y por /webcast/im/fetch), a través del protocolo de depuración
// de Chromium. No lee el HTML. El vídeo se bloquea para no gastar CPU ni red.
// Si no estás en directo, espera y vuelve a mirar cada minuto.
const { BrowserWindow } = require('electron');
const { Conector } = require('./base.js');
const tiktok = require('./tiktok.js');

const PARTICION = 'persist:tiktok';
const SIN_DIRECTO = 45_000;
const REVISAR = 60_000;

const usuarioDe = entrada => String(entrada || '').trim().replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase();

class TikTokVentana extends Conector {
  // regalos: lista de nombres (lib/regalos-tiktok.js); idioma(): el de la app en este momento.
  constructor(bus, opciones, { regalos = null, idioma = () => 'es' } = {}) {
    super(bus, 'tiktok', opciones);
    this.regalos = regalos;
    this.nombrar = (id, original) => (regalos ? regalos.nombre(id, original, idioma()) : original);
    this.ventana = null;
    this.temporizador = null;
    this.recibido = false;
  }

  conectar() {
    const usuario = usuarioDe(this.opciones.canal);
    if (!/^[a-z0-9._]{2,24}$/.test(usuario)) return this.fallo('Nombre de usuario de TikTok no válido');
    this.usuario = usuario;
    this.recibido = false;
    if (this.estado.estado !== 'esperando') this.cambiar('conectando');

    const win = new BrowserWindow({
      show: false, width: 500, height: 800,
      webPreferences: { partition: PARTICION, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    this.ventana = win;
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    // Sin vídeo: solo hace falta el chat.
    win.webContents.session.webRequest.onBeforeRequest((det, responder) => {
      responder({ cancel: det.resourceType === 'media' || /\.flv(\?|$)|\.m3u8(\?|$)|\/\/pull-[^/]*\.tiktokcdn/.test(det.url) });
    });

    const dbg = win.webContents.debugger;
    try { dbg.attach('1.3'); } catch (e) { return this.caida(`No se pudo observar la ventana de TikTok (${e.message})`); }
    const pendientes = new Set();
    dbg.on('message', (_e, metodo, p) => {
      if (metodo === 'Network.webSocketFrameReceived' && p.response?.opcode === 2) {
        this.procesar(() => tiktok.mensajesDeTrama(Buffer.from(p.response.payloadData, 'base64')));
      } else if (metodo === 'Network.responseReceived' && /\/webcast\/im\/fetch/.test(p.response?.url || '')) {
        pendientes.add(p.requestId);
      } else if (metodo === 'Network.loadingFinished' && pendientes.delete(p.requestId)) {
        dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId }).then(r => {
          const buf = Buffer.from(r.body, r.base64Encoded ? 'base64' : 'binary');
          this.procesar(() => tiktok.mensajesDeRespuesta(tiktok.descomprimir(buf)));
        }).catch(() => {});
      }
    });
    dbg.sendCommand('Network.enable').catch(() => {});

    win.webContents.on('did-fail-load', (_e, codigo, desc, _url, principal) => { if (principal && this.ventana === win) this.caida(`No carga tiktok.com (${desc || codigo})`); });
    win.webContents.on('render-process-gone', () => { if (this.ventana === win) this.caida('La ventana de TikTok se cerró'); });

    // Si no llega ningún mensaje del directo, no está en directo (o TikTok pide iniciar sesión): se vuelve a mirar.
    // Pero si llegan datos que no se entienden, sí hay directo y TikTok ha cambiado algo: se avisa.
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => {
      if (this.ventana !== win || this.recibido) return;
      if (this.raras) this.avisarFormato();
      else this.esperar();
    }, SIN_DIRECTO);
    win.loadURL(`https://www.tiktok.com/@${encodeURIComponent(usuario)}/live`).catch(() => {});
  }

  procesar(obtener) {
    let mensajes;
    try { mensajes = obtener(); } catch { return this.formato(false); }
    // Tramas sin mensajes (latidos, confirmaciones): ni se entienden ni dejan de entenderse.
    if (!mensajes.length) return;
    // Si TikTok cambia su formato, los tipos dejan de tener la forma de siempre (WebcastAlgoMessage).
    if (!mensajes.some(m => /^Webcast\w+Message$/.test(m.tipo))) return this.formato(false);
    this.formato(true);
    this.vivo();
    if (!this.recibido) {
      this.recibido = true;
      clearTimeout(this.temporizador);
      this.cambiar('conectado', `@${this.usuario}`);
      // Cuando el directo termina dejan de llegar mensajes: tras 5 minutos de silencio se vuelve a mirar.
      this.vigilar(5 * 60_000);
      // La lista de regalos solo se puede pedir desde la propia página del directo.
      const win = this.ventana;
      if (win) this.regalos?.actualizar(codigo => win.webContents.executeJavaScript(codigo));
    }
    for (const { tipo, datos } of mensajes) {
      let r;
      try { r = tiktok.interpretar(tipo, datos, this.usuario, this.nombrar); } catch { continue; }
      if (r?.mensaje) this.bus.mensaje(r.mensaje);
      else if (r?.social) this.bus.social({ plataforma: 'tiktok', ...r.social });
      // TikTok manda la cifra cada pocos segundos (WebcastRoomUserSeqMessage).
      else if (r && 'espectadores' in r) this.espectadores(r.espectadores);
    }
  }

  esperar() {
    this.cerrarVentana();
    this.cambiar('esperando', 'Sin directo ahora (o TikTok pide iniciar sesión). Se conectará solo al empezar');
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => { if (this.activo) this.conectar(); }, REVISAR);
  }

  cerrarVentana() {
    const win = this.ventana;
    this.ventana = null;
    try { win?.webContents.debugger.detach(); } catch { /* ya desconectado */ }
    try { win?.destroy(); } catch { /* ya cerrada */ }
  }

  cerrar() {
    clearTimeout(this.temporizador);
    this.cerrarVentana();
  }
}

// Ventana visible para iniciar sesión en TikTok (para directos que lo exigen). Comparte sesión con la oculta.
function abrirInicioSesion() {
  const win = new BrowserWindow({ width: 480, height: 760, title: 'Iniciar sesión en TikTok', autoHideMenuBar: true, webPreferences: { partition: PARTICION, sandbox: true, contextIsolation: true } });
  win.loadURL('https://www.tiktok.com/login');
  return win;
}

// Herramienta de descubrimiento (temporal): abre tu directo en una ventana VISIBLE con tu sesión y anota en un
// archivo las peticiones de red que hace la página (no las de imágenes, scripts ni analítica). Sirve para ver qué
// llamadas lanza TikTok cuando moderas con su propio menú (silenciar, bloquear, borrar...). No guarda cookies,
// cabeceras ni tokens: en las URL se tapan los valores de los parámetros de firma y de identificación del equipo.
const RUIDO = /\/(mcs|monitor|log|slardar|tea|apm|metrics|v1\/list|policy|passport\/web\/(ttwid|region))|\/webcast\/im\/fetch|\/api\/(recommend|related|preload)|byteoversea|tiktokv\.com\/(log|monitor)|mon\.|sentry|analytics|pangle|\.(png|jpe?g|webp|gif|svg|woff2?|css|js|mp4|flv|m3u8)(\?|$)/i;
const SECRETOS = /^(msToken|X-Bogus|_signature|a_bogus|verifyFp|fp|device_id|odinId|ttwid|WebIdLastTime|webcast_sdk_version|user_unique_id|screen_|browser_)/i;

function tapar(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (SECRETOS.test(k)) u.searchParams.set(k, '…');
    return u.toString();
  } catch { return url; }
}

function abrirDescubrimiento(entrada, archivo) {
  const fs = require('fs');
  const usuario = usuarioDe(entrada);
  if (!/^[a-z0-9._]{2,24}$/.test(usuario)) throw new Error('Nombre de usuario de TikTok no válido');
  const win = new BrowserWindow({ width: 1200, height: 850, title: 'TikTok: descubrir moderación', autoHideMenuBar: true, webPreferences: { partition: PARTICION, sandbox: true, contextIsolation: true } });
  win.webContents.setAudioMuted(true);
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  const vistas = new Map();
  const anotar = o => { try { fs.appendFileSync(archivo, JSON.stringify({ hora: new Date().toISOString(), ...o }) + String.fromCharCode(10)); } catch { /* sin disco */ } };
  anotar({ inicio: true, usuario });
  dbg.on('message', (_e, metodo, p) => {
    if (metodo === 'Network.requestWillBeSent') {
      const { request, type } = p;
      if (!['XHR', 'Fetch', 'Other'].includes(type) || !/tiktok|byte/i.test(request.url) || RUIDO.test(request.url)) return;
      vistas.set(p.requestId, { metodo: request.method, url: tapar(request.url), cuerpo: request.postData ? tapar(`http://x/?${request.postData}`).replace('http://x/?', '').slice(0, 600) : null });
    } else if (metodo === 'Network.responseReceived' && vistas.has(p.requestId)) {
      vistas.get(p.requestId).estado = p.response.status;
    } else if (metodo === 'Network.loadingFinished' && vistas.has(p.requestId)) {
      const v = vistas.get(p.requestId);
      vistas.delete(p.requestId);
      dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId })
        .then(r => anotar({ ...v, respuesta: r.base64Encoded ? '(binario)' : String(r.body).slice(0, 500) }))
        .catch(() => anotar(v));
    }
  });
  dbg.sendCommand('Network.enable').catch(() => {});
  win.on('closed', () => anotar({ fin: true }));
  win.loadURL(`https://www.tiktok.com/@${encodeURIComponent(usuario)}/live`).catch(() => {});
  return win;
}

module.exports = { TikTokVentana, abrirInicioSesion, abrirDescubrimiento, usuarioDe };
