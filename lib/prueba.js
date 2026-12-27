// Mensajes de prueba para ver el dock y el overlay sin estar en directo.
const { crear } = require('./mensaje.js');

const NOMBRES = ['LunaPixel', 'ElGranTaco', 'xX_Nebula_Xx', 'MarioGamer88', 'Sakura_Chan', 'DonPepe', 'Kiwi', 'ElMagoDelChat'];
const TEXTOS = ['¡Hola a todos!', 'jajaja qué buena jugada', '¿Desde dónde transmites?', 'GG', 'Esto se va a descontrolar 🔥', 'Primera vez por aquí, me encanta el stream', '¿Qué juego viene después?', 'vamos vamos vamos',
  // Largos, para probar el corte, el máximo de líneas y el filtro de mensajes largos.
  'Llevo viendo tus directos desde hace un montón de tiempo y nunca había escrito, pero hoy tenía que decirlo: esta partida está siendo de las mejores que te he visto, sigue así que vas genial',
  'COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA'];
const TEXTOS_EN = ['Hi everyone!', 'lol what a play', 'Where are you streaming from?', 'GG', 'This is about to get wild 🔥', 'First time here, loving the stream', "What game is next?", "let's goooo",
  "I've been watching your streams for ages and never wrote anything, but today I had to say it: this run is one of the best I've seen from you, keep it up, you're doing great",
  'COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA COPYPASTA'];
const PLATAFORMAS = ['twitch', 'youtube', 'tiktok', 'kick'];
// Solo combinaciones que existen de verdad (YouTube no avisa de follows, TikTok no tiene raids...).
const EXISTE_EN = {
  twitch: ['mensaje', 'follow', 'donacion', 'suscripcion', 'regalo_subs', 'raid', 'aviso'],
  youtube: ['mensaje', 'donacion', 'suscripcion', 'regalo_subs'],
  tiktok: ['mensaje', 'follow', 'donacion', 'suscripcion'],
  kick: ['mensaje', 'follow', 'donacion', 'suscripcion', 'regalo_subs', 'raid', 'aviso'],
};
// Recompensas de prueba: [título, coste en puntos, texto que escribe el espectador (si la recompensa lo pide)].
const CANJES = [['Hidratarse', 500, '¡A beber agua!'], ['Elige el personaje', 2000, ''], ['Saludo en cámara', 1000, '']];
const COLORES = ['#FF7F50', '#9ACD32', '#1E90FF', '#FF69B4', '#DAA520', '#00CED1', '#B07CFF'];
const azar = a => a[Math.floor(Math.random() * a.length)];

// Roles que existen en cada plataforma, para que la vista previa muestre sus insignias reales.
const ROLES = {
  twitch: ['mod', 'vip', 'sub', 'fundador', 'verificado'],
  youtube: ['mod', 'miembro', 'verificado'],
  kick: ['mod', 'vip', 'og', 'sub', 'regalador'],
  tiktok: ['mod', 'sub'],
};
const PROB = { mod: 0.15, vip: 0.12, og: 0.12, sub: 0.45, miembro: 0.45, fundador: 0.08, verificado: 0.06, regalador: 0.12 };
function rolesDe(plataforma) {
  const r = {};
  for (const rol of ROLES[plataforma] || []) r[rol] = Math.random() < PROB[rol];
  if (r.fundador) r.sub = true;
  return r;
}

let n = 0;
// Los títulos de los eventos se escriben en español y la interfaz los traduce; el texto del "espectador" no se traduce,
// así que se elige ya en el idioma de la interfaz.
// Con el nombre de una recompensa, el canje de prueba es el de esa recompensa.
function mensajePrueba(tipo = 'mensaje', idioma = 'es', recompensaElegida = '', conTexto = false) {
  const en = idioma === 'en';
  n++;
  const posibles = PLATAFORMAS.filter(p => EXISTE_EN[p].includes(tipo));
  const plataforma = azar(posibles.length ? posibles : PLATAFORMAS);
  const nombre = azar(NOMBRES);
  const base = {
    id: `prueba:${Date.now()}:${n}`, plataforma, canal: 'prueba',
    autor: { id: nombre, nombre, color: plataforma === 'youtube' ? null : azar(COLORES), roles: rolesDe(plataforma) },
  };
  switch (tipo) {
    case 'donacion': {
      const usd = azar([1, 2, 5, 10, 20, 50]);
      return crear({ ...base, tipo: 'donacion', texto: en ? 'Keep it up!' : '¡Sigue así!', titulo: `${usd} USD`, importe: { valor: usd, moneda: 'USD', usd } });
    }
    case 'suscripcion': return crear({ ...base, tipo: 'suscripcion', titulo: `${nombre} se ha suscrito 6 meses`, cantidad: 6, texto: en ? 'Half a year already 💜' : 'Medio año ya 💜' });
    case 'regalo_subs': return crear({ ...base, tipo: 'regalo_subs', titulo: `${nombre} regala 5 suscripciones`, cantidad: 5 });
    case 'raid': return crear({ ...base, tipo: 'raid', titulo: `Raid de ${nombre} con 42 espectadores`, cantidad: 42 });
    case 'follow': return crear({ ...base, tipo: 'follow', titulo: `${nombre} te sigue` });
    // Canje de puntos del canal (Twitch y Kick). Igual que los reales: el título lleva la recompensa y, en Twitch, el coste.
    case 'aviso': {
      const [recompensa, coste, texto] = recompensaElegida ? [recompensaElegida, 500, conTexto ? (en ? 'You are doing great!' : '¡Lo estás haciendo genial!') : ''] : azar(CANJES);
      const titulo = plataforma === 'twitch' ? `${nombre} canjea «${recompensa}» (${coste} puntos)` : `${nombre} canjea «${recompensa}»`;
      return crear({ ...base, id: base.id.replace('prueba:', 'prueba:canje:'), tipo: 'aviso', titulo, recompensa, texto: texto && en && !recompensaElegida ? 'Hydrate!' : texto });
    }
    default: return crear({ ...base, tipo: 'mensaje', texto: azar(en ? TEXTOS_EN : TEXTOS) });
  }
}

// Avisos de TikTok de cada tamaño, para probar /alertas-tiktok. Devuelve { mensaje } o { social }; null si no es de estos.
const REGALOS = { pequeno: ['5655', 'Rose', 10, 1], mediano: ['7934', 'Heart Me', 30, 1], grande: ['11046', 'Galaxy', 1, 1000] };
function pruebaTiktok(tipo, idioma = 'es', nombrar = (_id, original) => original) {
  const [, cual] = /^tiktok-(follow|likes|compartido|pequeno|mediano|grande|superfan)$/.exec(tipo) || [];
  if (!cual) return null;
  const nombre = azar(NOMBRES);
  const autor = { id: nombre, nombre };
  if (cual === 'likes') return { social: { plataforma: 'tiktok', tipo: 'likes', cantidad: 15, total: 0, autor, prueba: true } };
  if (cual === 'compartido') return { social: { plataforma: 'tiktok', tipo: 'compartido', autor, prueba: true } };
  const base = { id: `prueba:${Date.now()}:${++n}`, plataforma: 'tiktok', canal: 'prueba', autor };
  if (cual === 'follow') return { mensaje: crear({ ...base, tipo: 'follow', titulo: `${nombre} te sigue` }) };
  if (cual === 'superfan') return { mensaje: crear({ ...base, tipo: 'suscripcion', titulo: `${nombre} se ha suscrito`, cantidad: 1 }) };
  const [id, original, cantidad, valor] = REGALOS[cual];
  const diamantes = cantidad * valor;
  const regalo = { id, nombre: nombrar(id, original), cantidad, diamantes };
  return { mensaje: crear({
    ...base, tipo: 'donacion', regalo, cantidad, titulo: `${regalo.nombre}${cantidad > 1 ? ` ×${cantidad}` : ''} · ${diamantes} monedas`,
    importe: { valor: diamantes, moneda: 'MONEDAS', usd: Math.round(diamantes * 1.3) / 100 },
  }) };
}

// Envío automático de pruebas: mensajes de chat cada `mensajes` segundos y, alternando, un evento cada
// `eventos` segundos (rotando entre los tipos para verlos todos). Intervalos acotados para no saturar.
const EVENTOS = ['follow', 'suscripcion', 'donacion', 'regalo_subs', 'raid', 'aviso'];
const acotar = (v, min, max, def) => (Number.isFinite(v) ? Math.min(Math.max(v, min), max) : def);

class PruebaAuto {
  // enviar(tipo): manda un mensaje de prueba del tipo indicado.
  constructor(enviar) {
    this.enviar = enviar;
    this.estado = { activo: false, mensajes: 3, eventos: 15 };
    this.t1 = null;
    this.t2 = null;
    this.turno = 0;
  }

  configurar({ activo, mensajes, eventos }) {
    clearInterval(this.t1);
    clearInterval(this.t2);
    this.estado = {
      activo: !!activo,
      mensajes: acotar(mensajes, 0.5, 120, this.estado.mensajes),
      eventos: eventos === 0 ? 0 : acotar(eventos, 2, 600, this.estado.eventos),
    };
    if (!this.estado.activo) return;
    this.enviar('mensaje');
    this.t1 = setInterval(() => this.enviar('mensaje'), this.estado.mensajes * 1000);
    if (this.estado.eventos) this.t2 = setInterval(() => this.enviar(EVENTOS[this.turno++ % EVENTOS.length]), this.estado.eventos * 1000);
  }
}

module.exports = { mensajePrueba, pruebaTiktok, PruebaAuto, EVENTOS };
