const test = require('node:test');
const assert = require('node:assert/strict');
const mod = require('../lib/moderacion.js');
const cuenta = require('../lib/conectores/twitch-cuenta.js');
const { Twitch } = require('../lib/conectores/twitch.js');
const { KickOficial } = require('../lib/conectores/kick.js');
const { YouTube } = require('../lib/conectores/youtube.js');
const { Bus } = require('../lib/bus.js');

// Sustituye fetch por un registro de peticiones con respuestas guionizadas.
function simular(respuestas) {
  const llamadas = [];
  const original = global.fetch;
  global.fetch = async (url, op = {}) => {
    llamadas.push({ url: String(url), metodo: op.method || 'GET', cuerpo: op.body ? String(op.body) : null });
    const r = respuestas.shift() || { estado: 200, cuerpo: {} };
    return { ok: r.estado < 400, status: r.estado, text: async () => (r.cuerpo === undefined ? '' : JSON.stringify(r.cuerpo)) };
  };
  return { llamadas, restaurar: () => { global.fetch = original; } };
}

const helix = () => new cuenta.Helix(() => 'CID', () => 'TOK');

test('Twitch: borrar y expulsar usan Helix con el moderador', async () => {
  const s = simular([{ estado: 204, cuerpo: undefined }, { estado: 200, cuerpo: {} }, { estado: 200, cuerpo: {} }]);
  try {
    await mod.twitchBorrar(helix(), { idCanal: '1', idModerador: '2', idMensaje: 'abc' });
    await mod.twitchExpulsar(helix(), { idCanal: '1', idModerador: '2', idUsuario: '9', segundos: 600 });
    await mod.twitchExpulsar(helix(), { idCanal: '1', idModerador: '2', idUsuario: '9', segundos: 0 });
  } finally { s.restaurar(); }
  assert.equal(s.llamadas[0].metodo, 'DELETE');
  assert.match(s.llamadas[0].url, /moderation\/chat\?broadcaster_id=1&moderator_id=2&message_id=abc/);
  assert.deepEqual(JSON.parse(s.llamadas[1].cuerpo), { data: { user_id: '9', duration: 600 } });
  assert.deepEqual(JSON.parse(s.llamadas[2].cuerpo), { data: { user_id: '9' } }, 'ban permanente: sin duración');
});

test('errores: 403 y 401 con texto legible', async () => {
  const s = simular([{ estado: 403, cuerpo: { message: 'nope' } }, { estado: 401, cuerpo: {} }]);
  try {
    await assert.rejects(mod.twitchBorrar(helix(), { idCanal: '1', idModerador: '2', idMensaje: 'a' }), /no puede moderar/);
    await assert.rejects(mod.kickBorrar('T', { idMensaje: 'x' }), /Vuelve a iniciar sesión/);
  } finally { s.restaurar(); }
});

test('Kick: borrar y expulsar (minutos)', async () => {
  const s = simular([{ estado: 204, cuerpo: undefined }, { estado: 200, cuerpo: {} }, { estado: 200, cuerpo: {} }]);
  try {
    await mod.kickBorrar('T', { idMensaje: 'm-1' });
    await mod.kickExpulsar('T', { idCanal: '5', idUsuario: '7', segundos: 90 });
    await mod.kickExpulsar('T', { idCanal: '5', idUsuario: '7', segundos: 0 });
  } finally { s.restaurar(); }
  assert.equal(s.llamadas[0].metodo, 'DELETE');
  assert.match(s.llamadas[0].url, /\/chat\/m-1$/);
  assert.deepEqual(JSON.parse(s.llamadas[1].cuerpo), { broadcaster_user_id: 5, user_id: 7, duration: 2 });
  assert.deepEqual(JSON.parse(s.llamadas[2].cuerpo), { broadcaster_user_id: 5, user_id: 7 });
});

test('YouTube: se localiza el mensaje por autor y texto, y no se borra otro', () => {
  const items = [
    { id: 'A', authorDetails: { channelId: 'UC1' }, snippet: { displayMessage: 'hola', publishedAt: '2026-12-02T10:00:00Z' } },
    { id: 'B', authorDetails: { channelId: 'UC1' }, snippet: { displayMessage: 'spam', publishedAt: '2026-12-02T10:00:05Z' } },
    { id: 'C', authorDetails: { channelId: 'UC2' }, snippet: { displayMessage: 'spam', publishedAt: '2026-12-02T10:00:05Z' } },
  ];
  const f = Date.parse('2026-12-02T10:00:05Z');
  assert.equal(mod.elegirMensajeYouTube(items, { idAutor: 'UC1', texto: 'spam', fecha: f }).id, 'B');
  assert.equal(mod.elegirMensajeYouTube(items, { idAutor: 'UC3', texto: 'spam', fecha: f }), null);
  assert.equal(mod.elegirMensajeYouTube(items, { idAutor: 'UC1', texto: 'otro texto', fecha: f + 600_000 }), null);
});

test('YouTube: borrar busca el mensaje y lo borra; expulsar manda el ban', async () => {
  const s = simular([
    { estado: 200, cuerpo: { items: [{ id: 'LCC.1', authorDetails: { channelId: 'UC1' }, snippet: { displayMessage: 'spam', publishedAt: new Date().toISOString() } }] } },
    { estado: 204, cuerpo: undefined },
    { estado: 200, cuerpo: {} },
  ]);
  try {
    await mod.youtubeBorrar('T', { idChat: 'CHAT', idAutor: 'UC1', texto: 'spam', fecha: Date.now() });
    await mod.youtubeExpulsar('T', { idChat: 'CHAT', idAutor: 'UC1', segundos: 300 });
  } finally { s.restaurar(); }
  assert.match(s.llamadas[0].url, /liveChat\/messages\?.*liveChatId=CHAT/);
  assert.equal(s.llamadas[1].metodo, 'DELETE');
  assert.match(s.llamadas[1].url, /id=LCC\.1/);
  assert.deepEqual(JSON.parse(s.llamadas[2].cuerpo).snippet, { liveChatId: 'CHAT', type: 'temporary', bannedUserDetails: { channelId: 'UC1' }, banDurationSeconds: 300 });
});

test('Twitch (conector): sin permiso de moderación avisa; con permiso borra y banea', async () => {
  const mensaje = { id: 'twitch:abc', plataforma: 'twitch', autor: { id: '9' } };
  let sesion = { access_token: 'AT', refresh_token: 'RT', expira: Date.now() + 3600_000, user_id: '2', alcances: ['moderator:read:followers'] };
  const t = new Twitch(new Bus(), { canal: 'x' }, { sesion: () => sesion, guardarSesion: s => { sesion = s; }, clientId: () => 'CID' });
  t.idCanal = '1';
  await assert.rejects(t.moderar({ accion: 'borrar', m: mensaje }), /Activar moderación/);
  sesion = { ...sesion, alcances: ['moderator:manage:chat_messages', 'moderator:manage:banned_users'] };
  const s = simular([{ estado: 204, cuerpo: undefined }, { estado: 200, cuerpo: {} }]);
  try {
    await t.moderar({ accion: 'borrar', m: mensaje });
    await t.moderar({ accion: 'banear', m: mensaje });
  } finally { s.restaurar(); clearTimeout(t.renovacion); }
  assert.match(s.llamadas[0].url, /message_id=abc/);
  assert.deepEqual(JSON.parse(s.llamadas[1].cuerpo), { data: { user_id: '9' } });
});

test('Kick y YouTube (conectores): piden iniciar sesión o el permiso', async () => {
  const k = new KickOficial(new Bus(), { puente: 'https://p.example' }, { sesion: () => ({ access_token: 'A', expira: Date.now() + 3600_000, user_id: 5 }), guardarSesion() {} });
  await assert.rejects(k.moderar({ accion: 'borrar', m: { id: 'kick:1', autor: { id: '7' } } }), /falta el permiso de moderación/);
  const y = new YouTube(new Bus(), { canal: '@x' }, { sesion: () => null, guardarSesion() {}, credenciales: () => ({}) });
  await assert.rejects(y.moderar({ accion: 'borrar', m: { id: 'youtube:1', autor: { id: 'UC1' } } }), /inicia sesión con Google/);
});

test('sesión de Twitch: guarda los permisos concedidos y sabe si puede moderar', () => {
  assert.equal(cuenta.puedeModerar({ alcances: ['moderator:manage:chat_messages', 'moderator:manage:banned_users'] }), true);
  assert.equal(cuenta.puedeModerar({ alcances: ['channel:read:redemptions'] }), false);
  assert.equal(cuenta.puedeModerar(null), false);
  assert.ok(cuenta.ALCANCES.includes('moderator:manage:banned_users'));
});

test('insignias: Kick elige la de los meses justos y Twitch lee el formato público', () => {
  const ik = require('../lib/insignias-kick.js');
  const l = ik.leerInsignias({ subscriber_badges: [{ months: 3, badge_image: { src: 'https://a/3.png' } }, { months: 1, badge_image: { src: 'https://a/1.png' } }, { months: 6, badge_image: { src: 'http://x' } }] });
  assert.deepEqual(l.map(b => b.meses), [1, 3]);
  assert.equal(ik.insigniaPara(l, 2).meses, 1);
  assert.equal(ik.insigniaPara(l, 40).meses, 3);
  const t = new ik.InsigniasKick();
  t.porCanal.set('x', l);
  const m = t.aplicar({ tipo: 'mensaje', canal: 'x', autor: { roles: { sub: true }, meses: 4 } });
  assert.equal(m.autor.insignias[0].img, 'https://a/3.png');
  const mapa = cuenta.Insignias.mapaDe([[{ set_id: 'subscriber', versions: [{ id: '0', image_url_1x: 'https://i/1', title: 'Sub' }] }]]);
  assert.equal(mapa.get('subscriber/0').tipo, 'sub');
});
