// Moderación del chat desde el dock: borrar un mensaje, expulsar un rato (timeout) o banear.
// Cada plataforma tiene su API y sus permisos; aquí solo están las llamadas, sin estado, para poder probarlas.
// Todas devuelven normalmente y lanzan Error con un texto legible si la plataforma rechaza la orden.
const { pedir } = require('./conectores/twitch-cuenta.js');

const ACCIONES = ['borrar', 'expulsar', 'banear'];
// Duraciones que ofrece el dock para expulsar (en segundos).
const DURACIONES = [60, 600, 3600, 86400];

function fallo(plataforma, r) {
  const detalle = r.cuerpo?.message || r.cuerpo?.error?.message || r.cuerpo?.error_description || (typeof r.cuerpo?.error === 'string' ? r.cuerpo.error : '') || '';
  if (r.estado === 401) return new Error(`${plataforma}: la sesión ha caducado o le faltan permisos de moderación. Vuelve a iniciar sesión.`);
  if (r.estado === 403) return new Error(`${plataforma}: tu cuenta no puede moderar este canal${detalle ? ` (${detalle})` : ''}`);
  return new Error(`${plataforma} rechazó la orden (${r.estado}${detalle ? `: ${detalle}` : ''})`);
}

// ---------- Twitch (Helix) ----------

const ALCANCES_TWITCH = ['moderator:manage:chat_messages', 'moderator:manage:banned_users'];

// helix: instancia de twitch-cuenta.Helix. Hace falta ser el dueño del canal o moderador.
async function twitchBorrar(helix, { idCanal, idModerador, idMensaje }) {
  const q = new URLSearchParams({ broadcaster_id: idCanal, moderator_id: idModerador, message_id: idMensaje });
  const r = await helix.borrar(`/moderation/chat?${q}`);
  if (!r.ok) throw fallo('Twitch', r);
}

// segundos = 0 → ban permanente; si no, timeout de esa duración.
async function twitchExpulsar(helix, { idCanal, idModerador, idUsuario, segundos = 0, motivo = '' }) {
  const q = new URLSearchParams({ broadcaster_id: idCanal, moderator_id: idModerador });
  const data = { user_id: idUsuario };
  if (segundos > 0) data.duration = Math.min(Math.round(segundos), 1209600);
  if (motivo) data.reason = motivo.slice(0, 500);
  const r = await helix.post(`/moderation/bans?${q}`, { data });
  if (!r.ok) throw fallo('Twitch', r);
}

// ---------- Kick (API pública) ----------

const ALCANCES_KICK = ['moderation:chat_message:manage', 'moderation:ban'];
const KICK_API = 'https://api.kick.com/public/v1';

async function kickBorrar(token, { idMensaje }) {
  const r = await pedir(`${KICK_API}/chat/${encodeURIComponent(idMensaje)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw fallo('Kick', r);
}

async function kickExpulsar(token, { idCanal, idUsuario, segundos = 0, motivo = '' }) {
  const cuerpo = { broadcaster_user_id: Number(idCanal), user_id: Number(idUsuario) };
  // Kick cuenta el timeout en minutos (1 a 10080).
  if (segundos > 0) cuerpo.duration = Math.min(Math.max(Math.ceil(segundos / 60), 1), 10080);
  if (motivo) cuerpo.reason = motivo.slice(0, 100);
  const r = await pedir(`${KICK_API}/moderation/bans`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  if (!r.ok) throw fallo('Kick', r);
}

// ---------- YouTube (Data API v3 con OAuth de Google) ----------
// El chat se lee sin cuenta, pero moderar necesita la API oficial. Google exige un "ID de cliente" propio del
// streamer (Google Cloud → tipo "TV y dispositivos de entrada limitada"). El inicio de sesión es por código.

const GOOGLE_DISPOSITIVO = 'https://oauth2.googleapis.com/device/code';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const YT_API = 'https://www.googleapis.com/youtube/v3';
const ALCANCE_YOUTUBE = 'https://www.googleapis.com/auth/youtube';
const formulario = campos => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(campos) });

async function youtubePedirCodigo(clientId) {
  const r = await pedir(GOOGLE_DISPOSITIVO, formulario({ client_id: clientId, scope: ALCANCE_YOUTUBE }));
  if (!r.ok || !r.cuerpo?.device_code) throw new Error(r.cuerpo?.error_description || `Google no dio un código (${r.estado})`);
  return r.cuerpo; // { device_code, user_code, verification_url, expires_in, interval }
}

const sesionGoogle = (c, anterior = {}) => ({ ...anterior, access_token: c.access_token, refresh_token: c.refresh_token || anterior.refresh_token, expira: Date.now() + Number(c.expires_in || 3600) * 1000 });

async function youtubeEsperar({ clientId, clientSecret }, codigo, { cancelado = () => false, dormir = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const fin = Date.now() + Number(codigo.expires_in || 1800) * 1000;
  let intervalo = Math.max(Number(codigo.interval || 5), 1) * 1000;
  while (Date.now() < fin) {
    await dormir(intervalo);
    if (cancelado()) throw new Error('Cancelado');
    const r = await pedir(GOOGLE_TOKEN, formulario({ client_id: clientId, client_secret: clientSecret || '', device_code: codigo.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }));
    if (r.ok && r.cuerpo?.access_token) return sesionGoogle(r.cuerpo);
    const e = r.cuerpo?.error;
    if (e === 'slow_down') intervalo += 5000;
    else if (e !== 'authorization_pending') throw new Error(r.cuerpo?.error_description || e || `Google rechazó el inicio de sesión (${r.estado})`);
  }
  throw new Error('El código ha caducado');
}

// Devuelve la sesión con el token al día, o null si Google ya no la acepta.
async function youtubeRenovar({ clientId, clientSecret }, sesion) {
  if (sesion.expira && sesion.expira - Date.now() > 60_000) return sesion;
  if (!sesion.refresh_token) return null;
  const r = await pedir(GOOGLE_TOKEN, formulario({ client_id: clientId, client_secret: clientSecret || '', refresh_token: sesion.refresh_token, grant_type: 'refresh_token' }));
  if (r.ok && r.cuerpo?.access_token) return sesionGoogle(r.cuerpo, sesion);
  if (r.estado === 400 || r.estado === 401) return null;
  throw new Error(`Google no responde (${r.estado})`);
}

const cabYT = token => ({ Authorization: `Bearer ${token}` });

// Chat en directo de un vídeo. Cuesta 1 unidad de cuota.
async function youtubeIdChat(token, video) {
  const r = await pedir(`${YT_API}/videos?part=liveStreamingDetails&id=${encodeURIComponent(video)}`, { headers: cabYT(token) });
  if (!r.ok) throw fallo('YouTube', r);
  const id = r.cuerpo?.items?.[0]?.liveStreamingDetails?.activeLiveChatId;
  if (!id) throw new Error('YouTube: no encuentro el chat de este directo');
  return id;
}

// Los ids que usa el lector del chat no son los de la API oficial, así que para borrar se busca el mensaje
// entre los últimos del chat: mismo autor y mismo texto (o, si no, el más cercano en el tiempo).
const norm = t => String(t || '').replace(/\s+/g, ' ').trim();
function elegirMensajeYouTube(items, { idAutor, texto, fecha }) {
  const suyos = (items || []).filter(i => i.authorDetails?.channelId === idAutor);
  if (!suyos.length) return null;
  const mismo = suyos.filter(i => norm(i.snippet?.displayMessage) === norm(texto));
  const candidatos = mismo.length ? mismo : suyos;
  const dist = i => Math.abs((Date.parse(i.snippet?.publishedAt) || 0) - fecha);
  const mejor = candidatos.reduce((a, b) => (dist(b) < dist(a) ? b : a));
  // Sin coincidencia de texto, solo se acepta si es de ese mismo momento: mejor no borrar que borrar otro mensaje.
  return mismo.length || dist(mejor) < 20_000 ? mejor : null;
}

async function youtubeBorrar(token, { idChat, idAutor, texto, fecha }) {
  let pagina = '';
  let encontrado = null;
  for (let i = 0; i < 5 && !encontrado; i++) {
    const q = new URLSearchParams({ liveChatId: idChat, part: 'snippet,authorDetails', maxResults: '2000' });
    if (pagina) q.set('pageToken', pagina);
    const r = await pedir(`${YT_API}/liveChat/messages?${q}`, { headers: cabYT(token) });
    if (!r.ok) throw fallo('YouTube', r);
    encontrado = elegirMensajeYouTube(r.cuerpo?.items, { idAutor, texto, fecha });
    pagina = r.cuerpo?.nextPageToken;
    if (!pagina || !r.cuerpo?.items?.length) break;
  }
  if (!encontrado) throw new Error('YouTube: ese mensaje ya no está entre los últimos del chat');
  const r = await pedir(`${YT_API}/liveChat/messages?id=${encodeURIComponent(encontrado.id)}`, { method: 'DELETE', headers: cabYT(token) });
  if (!r.ok) throw fallo('YouTube', r);
}

async function youtubeExpulsar(token, { idChat, idAutor, segundos = 0 }) {
  const snippet = { liveChatId: idChat, type: segundos > 0 ? 'temporary' : 'permanent', bannedUserDetails: { channelId: idAutor } };
  if (segundos > 0) snippet.banDurationSeconds = Math.round(segundos);
  const r = await pedir(`${YT_API}/liveChat/bans?part=snippet`, { method: 'POST', headers: { ...cabYT(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ snippet }) });
  if (!r.ok) throw fallo('YouTube', r);
}

module.exports = {
  ACCIONES, DURACIONES, ALCANCES_TWITCH, ALCANCES_KICK, ALCANCE_YOUTUBE,
  twitchBorrar, twitchExpulsar, kickBorrar, kickExpulsar,
  youtubePedirCodigo, youtubeEsperar, youtubeRenovar, youtubeIdChat, youtubeBorrar, youtubeExpulsar, elegirMensajeYouTube,
};
