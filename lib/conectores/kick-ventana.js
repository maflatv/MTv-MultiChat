// Kick en modo ventana (solo en la app de escritorio, necesita Electron).
// Abre el chat emergente de Kick en una ventana oculta de Chromium, un navegador real, y escucha
// los mensajes que llegan por la conexión de chat de la propia página, a través del protocolo de
// depuración de Chromium. No lee el HTML, así que un cambio de diseño de Kick no lo rompe, y la
// ventana no se pausa al estar oculta. No hace falta iniciar sesión ni servidor puente.
const { BrowserWindow } = require('electron');
const { Conector } = require('./base.js');
const { InsigniasKick } = require('../insignias-kick.js');
const { interpretarPusher, eventosDeTrama, espectadoresKick } = require('./kick.js');
const { EmotesCanal } = require('../emotes.js');

const LIMITE_CARGA = 45_000;
// Kick actualiza la cifra más o menos cada minuto (la página del canal también pregunta cada minuto).
const ESPECTADORES_CADA = 60_000;

// Eventos del chat que se reciben pero no se muestran (no indican que Kick haya cambiado su formato).
const IGNORADOS = /\\(Pinned\w*|Poll\w*|ChatroomUpdatedEvent|StreamerIsLive|StopStreamBroadcast|LivestreamUpdated|ChatMoveToSupportedChannelEvent|UserUnbannedEvent|MessageEditedEvent|\w*Leaderboard\w*|\w*Prediction\w*|\w*Goal\w*|RewardRedeemedEvent|ViewerCountUpdated\w*)$/;


class KickVentana extends Conector {
  constructor(bus, opciones) {
    super(bus, 'kick', opciones);
    this.ventana = null;
    this.espera = null;
    this.emotes = new EmotesCanal('kick');
    this.insignias = new InsigniasKick();
  }

  conectar() {
    const canal = String(this.opciones.canal || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?kick\.com\//, '').replace(/[/?#].*$/, '');
    if (!/^[a-z0-9_-]{2,25}$/.test(canal)) return this.fallo('Nombre de canal no válido');
    this.canal = canal;
    this.insignias.precargar(canal);
    this.cambiar('conectando');

    const win = new BrowserWindow({
      show: false, width: 420, height: 720,
      // Sesión propia, aparte de las demás ventanas de la app.
      webPreferences: { partition: 'persist:kick', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    this.ventana = win;
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    const dbg = win.webContents.debugger;
    try {
      dbg.attach('1.3');
    } catch (e) {
      return this.caida(`No se pudo observar la ventana de Kick (${e.message})`);
    }
    const pendientes = new Set();
    dbg.on('message', (_e, metodo, p) => {
      if (metodo === 'Network.webSocketFrameReceived') this.trama(p.response?.payloadData);
      // La página pide los datos del canal; de ahí sale el ID para los emotes de 7TV.
      else if (metodo === 'Network.responseReceived' && /\/api\/v2\/channels\/[^/?]+(\?|$)/.test(p.response?.url || '')) pendientes.add(p.requestId);
      else if (metodo === 'Network.loadingFinished' && pendientes.delete(p.requestId)) {
        dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId }).then(r => {
          const j = JSON.parse(r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body);
          if (j?.user_id) this.emotes.preparar(String(j.user_id)).catch(() => {});
        }).catch(() => {});
      }
      else if (metodo === 'Network.webSocketClosed' && this.estado.estado === 'conectado') this.caida('Kick cerró la conexión de chat');
    });
    dbg.sendCommand('Network.enable').catch(() => {});

    win.webContents.on('did-fail-load', (_e, codigo, desc, _url, principal) => { if (principal && this.ventana === win) this.caida(`No carga kick.com (${desc || codigo})`); });
    win.webContents.on('render-process-gone', () => { if (this.ventana === win) this.caida('La ventana de Kick se cerró'); });

    // Si en un tiempo razonable no se suscribe a ningún chat, el canal no existe o Kick no carga.
    clearTimeout(this.espera);
    this.espera = setTimeout(() => { if (this.ventana === win && this.estado.estado !== 'conectado') this.caida('Kick no abre el chat. ¿Está bien escrito el canal?'); }, LIMITE_CARGA);

    win.loadURL(`https://kick.com/popout/${encodeURIComponent(canal)}/chat`).catch(() => {});
    // Pusher manda un ping cada pocos minutos: si no llega nada en 6 minutos, se reconecta.
    this.vigilar(6 * 60_000);
  }

  trama(texto) {
    if (typeof texto !== 'string' || !texto.startsWith('{')) return;
    this.vivo();
    const { suscrito, eventos, malas } = eventosDeTrama(texto);
    if (malas) this.formato(false);
    if (suscrito && this.estado.estado !== 'conectado') {
      clearTimeout(this.espera);
      if (!this.emotes.id) this.emotes.preparar('global').catch(() => {});
      this.cambiar('conectado', `kick.com/${this.canal}`);
      this.vigilarEspectadores();
    }
    for (const t of eventos) {
      // Solo cuentan los eventos del chat (App\Events\...); los del sistema de conexión no dicen nada.
      const delChat = /^App\\Events\\/.test(t.event || '');
      let datos = t.data;
      if (typeof datos === 'string') { try { datos = JSON.parse(datos); } catch { if (delChat) this.formato(false); continue; } }
      const r = interpretarPusher(t.event, datos, this.canal);
      // Eventos del chat que no se muestran a propósito (encuestas, fijados...) no son un fallo de formato.
      if (delChat) this.formato(!!r || IGNORADOS.test(t.event));
      if (r?.mensaje) { r.mensaje.partes = this.emotes.aplicar(r.mensaje.partes); this.bus.mensaje(this.insignias.aplicar(r.mensaje)); }
      else if (r?.borrar) this.bus.borrar(r.borrar);
    }
  }

  // Espectadores en directo. El chat emergente no los recibe (la página del canal los pide aparte), así que
  // se piden desde la propia ventana, con su sesión de navegador: la web de Kick bloquea las peticiones de Node.
  vigilarEspectadores() {
    clearInterval(this.sondeo);
    const win = this.ventana;
    const mirar = async () => {
      if (this.ventana !== win || win.isDestroyed()) return;
      try {
        const r = await win.webContents.executeJavaScript(
          `fetch('/api/v2/channels/${encodeURIComponent(this.canal)}/livestream', { headers: { Accept: 'application/json' } })
            .then(async r => ({ estado: r.status, cuerpo: r.ok ? await r.json() : null })).catch(() => null)`);
        if (this.ventana !== win || !r) return;
        const n = espectadoresKick(r);
        if (n !== undefined) this.espectadores(n);
      } catch { /* se vuelve a intentar en el siguiente turno */ }
    };
    this.sondeo = setInterval(mirar, ESPECTADORES_CADA);
    mirar();
  }

  cerrar() {
    clearInterval(this.sondeo);
    clearTimeout(this.espera);
    const win = this.ventana;
    this.ventana = null;
    try { win?.webContents.debugger.detach(); } catch { /* ya desconectado */ }
    try { win?.destroy(); } catch { /* ya cerrada */ }
  }
}

module.exports = { KickVentana };
