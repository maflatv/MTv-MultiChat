// Estadísticas del directo en curso para los paneles de OBS (/panel): feed de eventos, top del chat,
// top de regalos, totales, serie de espectadores y progreso de la meta.
// Vive en memoria y se guarda en userdata/sesion.json para no perderlo si se reinicia la app.
// "Reiniciar" empieza un directo nuevo (a mano desde el panel); no se adivina cuándo acaba uno.
const fs = require('fs');
const path = require('path');

const MAX_EVENTOS = 100;
const MAX_REGALOS = 200;        // historial de regalos
const MAX_PUNTOS = 1440;        // un punto cada 30 s = 12 h
const INTERVALO_PUNTO = 30_000;
const CADUCA = 12 * 3600_000;   // una sesión guardada más vieja que esto no se retoma
const USD_POR_SUB = 4.99;       // para ordenar el top de regalos: una suscripción pesa como un sub de nivel 1
const PLATAFORMAS = ['twitch', 'youtube', 'tiktok', 'kick'];
const vacio = () => ({ mensajes: 0, usd: 0, monedas: 0, bits: 0, subs: 0, follows: 0, raids: 0, raidEspectadores: 0, donaciones: 0, regalos: 0, likes: 0, compartidos: 0 });
const TIPOS_EVENTO = new Set(['donacion', 'suscripcion', 'regalo_subs', 'raid', 'follow']);

class Sesion {
  constructor({ archivo = null, ahora = Date.now } = {}) {
    this.archivo = archivo;
    this.ahora = ahora;
    this.sucio = false;
    this.temporizador = null;
    this.reiniciar(false);
    this.cargar();
  }

  reiniciar(guardar = true) {
    this.inicio = this.ahora();
    this.eventos = [];
    this.chat = new Map();      // plataforma:id → { nombre, plataforma, avatar, n }
    this.regalos = new Map();   // plataforma:id → { nombre, plataforma, avatar, usd, monedas, bits, subs, n }
    this.totales = vacio();
    this.por = {};              // plataforma → totales de esa plataforma
    this.historialRegalos = []; // [{ id, fecha, plataforma, nombre, avatar, regalo: { id, nombre, cantidad, diamantes }, imagen }]
    this.likesDirecto = 0;      // último total de «me gusta» que dio la plataforma
    this.serie = [];            // [{ t, total, p: { plataforma: espectadores } }]
    this.pico = 0;
    this.picoPlataformas = {};
    this.ultimoPunto = 0;
    if (guardar) this.marcar();
  }

  // Registra un mensaje del bus. Los avisos del sistema no cuentan.
  registrar(m) {
    if (!m || m.tipo === 'aviso') return false;
    const clave = `${m.plataforma}:${m.autor?.id || m.autor?.nombre || '?'}`;
    // Cada cifra se suma al total general y al de su plataforma.
    const sumar = fn => { fn(this.totales); fn(this.por[m.plataforma] ||= vacio()); };
    if (m.tipo === 'mensaje') {
      sumar(t => t.mensajes++);
      const c = this.chat.get(clave) || { nombre: m.autor.nombre, plataforma: m.plataforma, avatar: m.autor.avatar || null, n: 0 };
      c.n++;
      c.nombre = m.autor.nombre || c.nombre;
      c.avatar = m.autor.avatar || c.avatar;
      this.chat.set(clave, c);
      this.marcar();
      return true; // el chat cambia el top, pero no es un evento de la lista
    }
    if (!TIPOS_EVENTO.has(m.tipo)) return false;

    const imp = m.importe;
    const usd = Number(imp?.usd) || 0;
    let subs = 0;
    if (m.tipo === 'donacion') {
      sumar(t => {
        t.donaciones++;
        t.usd += usd;
        if (imp?.moneda === 'MONEDAS') t.monedas += Number(imp.valor) || 0;
        if (imp?.moneda === 'BITS') t.bits += Number(imp.valor) || 0;
      });
    } else if (m.tipo === 'suscripcion') { subs = 1; sumar(t => { t.subs += 1; }); }
    else if (m.tipo === 'regalo_subs') { subs = Math.max(1, Number(m.cantidad) || 1); sumar(t => { t.subs += subs; }); }
    else if (m.tipo === 'follow') sumar(t => t.follows++);
    else if (m.tipo === 'raid') sumar(t => { t.raids++; t.raidEspectadores += Number(m.cantidad) || 0; });

    if (m.tipo === 'donacion' || subs) {
      const r = this.regalos.get(clave) || { nombre: m.autor.nombre, plataforma: m.plataforma, avatar: m.autor.avatar || null, usd: 0, monedas: 0, bits: 0, subs: 0, n: 0 };
      r.n++;
      r.usd += usd;
      r.subs += subs;
      if (m.tipo === 'donacion' && imp?.moneda === 'MONEDAS') r.monedas += Number(imp.valor) || 0;
      if (m.tipo === 'donacion' && imp?.moneda === 'BITS') r.bits += Number(imp.valor) || 0;
      r.nombre = m.autor.nombre || r.nombre;
      r.avatar = m.autor.avatar || r.avatar;
      this.regalos.set(clave, r);
    }

    if (m.regalo) {
      const g = m.regalo;
      sumar(t => { t.regalos += Math.max(1, Number(g.cantidad) || 1); });
      this.historialRegalos.push({
        id: m.id, fecha: m.fecha, plataforma: m.plataforma, nombre: m.autor?.nombre || '', avatar: m.autor?.avatar || null,
        regalo: { id: g.id, nombre: g.nombre, cantidad: g.cantidad, diamantes: g.diamantes }, imagen: m.imagen || null,
      });
      if (this.historialRegalos.length > MAX_REGALOS) this.historialRegalos.shift();
    }

    this.eventos.push({
      id: m.id, plataforma: m.plataforma, tipo: m.tipo, fecha: m.fecha,
      nombre: m.autor?.nombre || '', avatar: m.autor?.avatar || null,
      titulo: m.titulo || '', texto: m.texto || '', cantidad: m.cantidad || 0,
      importe: imp ? { valor: imp.valor, moneda: imp.moneda, usd: imp.usd ?? null } : null,
      imagen: m.imagen || null,
    });
    if (this.eventos.length > MAX_EVENTOS) this.eventos.shift();
    this.marcar();
    return true;
  }

  // «Me gusta» y veces compartido. El total que manda la plataforma es de todo el directo, también de antes de
  // abrir la app, así que manda sobre la suma; si baja a menos de la mitad es que ha empezado otro directo.
  social({ plataforma, tipo, cantidad = 1, total = 0, prueba = false }) {
    if (prueba) return false;
    const sumar = fn => { fn(this.totales); fn(this.por[plataforma] ||= vacio()); };
    if (tipo === 'compartido') sumar(t => t.compartidos++);
    else if (tipo === 'likes') {
      const nuevo = !total ? cantidad : total < this.likesDirecto / 2 ? total : Math.max(0, total - this.likesDirecto);
      if (total) this.likesDirecto = total < this.likesDirecto / 2 ? total : Math.max(total, this.likesDirecto);
      if (!nuevo) return false;
      sumar(t => { t.likes += nuevo; });
    } else return false;
    this.marcar();
    return true;
  }

  // Toma los espectadores de ahora (suma de las plataformas con cifra). Devuelve true si algo cambió.
  muestrear(conexiones) {
    const con = (conexiones || []).filter(c => Number.isFinite(c.espectadores));
    for (const c of conexiones || []) {
      if (Number.isFinite(c.maximo)) this.picoPlataformas[c.plataforma] = Math.max(this.picoPlataformas[c.plataforma] || 0, c.maximo);
    }
    if (!con.length) return false;
    const total = con.reduce((s, c) => s + c.espectadores, 0);
    const ahora = this.ahora();
    let cambio = false;
    if (total > this.pico) { this.pico = total; cambio = true; }
    if (ahora - this.ultimoPunto >= INTERVALO_PUNTO) {
      this.serie.push({ t: ahora, total, p: Object.fromEntries(con.map(c => [c.plataforma, c.espectadores])) });
      if (this.serie.length > MAX_PUNTOS) this.serie.shift();
      this.ultimoPunto = ahora;
      cambio = true;
    }
    if (cambio) this.marcar();
    return cambio;
  }

  // Progreso de la meta del directo con lo acumulado en la sesión.
  progreso(meta, conexiones, t = this.totales) {
    if (!meta?.activa) return null;
    const actual = {
      seguidores: t.follows,
      monedas: t.monedas,
      usd: t.usd,
      subs: t.subs,
      espectadores: (conexiones || []).reduce((s, c) => s + (Number.isFinite(c.espectadores) ? c.espectadores : 0), 0),
    }[meta.tipo] ?? 0;
    const valor = Math.round(((Number(meta.base) || 0) + actual) * 100) / 100;
    const objetivo = Math.max(1, Number(meta.objetivo) || 1);
    return { tipo: meta.tipo, titulo: meta.titulo || '', valor, objetivo, porcentaje: Math.min(100, Math.round(valor / objetivo * 100)) };
  }

  // Vista de una plataforma (o de todas si plat es null).
  vista(plat, { meta, conexiones, top }) {
    const de = x => !plat || x.plataforma === plat;
    const cx = (conexiones || []).filter(de);
    const puntaje = r => r.usd + r.subs * USD_POR_SUB;
    const base = plat ? { ...vacio(), ...this.por[plat] } : this.totales;
    const chat = [...this.chat.values()].filter(de);
    const regalos = [...this.regalos.values()].filter(de);
    const serie = plat ? this.serie.filter(p => p.p && p.p[plat] != null).map(p => ({ t: p.t, total: p.p[plat] })) : this.serie.map(p => ({ t: p.t, total: p.total }));
    const pico = plat ? Math.max(this.picoPlataformas[plat] || 0, ...serie.map(p => p.total)) : this.pico;
    return {
      totales: { ...base, usd: Math.round(base.usd * 100) / 100, chatters: chat.length, donantes: regalos.length },
      eventos: this.eventos.filter(de).slice(-50),
      historialRegalos: this.historialRegalos.filter(de).slice(-50),
      topChat: chat.sort((a, b) => b.n - a.n).slice(0, top),
      topRegalos: regalos.filter(r => puntaje(r) > 0 || r.monedas || r.bits)
        .sort((a, b) => (puntaje(b) - puntaje(a)) || (b.monedas - a.monedas) || (b.bits - a.bits)).slice(0, top)
        .map(r => ({ ...r, usd: Math.round(r.usd * 100) / 100 })),
      espectadores: { ahora: cx.some(c => Number.isFinite(c.espectadores)) ? cx.reduce((s, c) => s + (Number.isFinite(c.espectadores) ? c.espectadores : 0), 0) : null, pico, media: serie.length ? Math.round(serie.reduce((s, p) => s + p.total, 0) / serie.length) : null, picoPlataformas: this.picoPlataformas, serie: serie.slice(-MAX_PUNTOS) },
      meta: this.progreso(meta, cx, base),
    };
  }

  // Todo junto, y además cada plataforma por separado (para las vistas /panel?plataforma=...).
  snapshot({ meta = null, conexiones = [], top = 10 } = {}) {
    const o = { meta, conexiones, top };
    return { inicio: this.inicio, ...this.vista(null, o), plataformas: Object.fromEntries(PLATAFORMAS.map(p => [p, this.vista(p, o)])) };
  }

  // ---------- Persistencia ----------
  marcar() {
    this.sucio = true;
    if (!this.archivo || this.temporizador) return;
    this.temporizador = setTimeout(() => { this.temporizador = null; this.guardar(); }, 5000);
    this.temporizador.unref?.();
  }

  guardar() {
    if (!this.archivo || !this.sucio) return;
    this.sucio = false;
    const datos = {
      inicio: this.inicio, guardado: this.ahora(), eventos: this.eventos, chat: [...this.chat], regalos: [...this.regalos],
      historialRegalos: this.historialRegalos, likesDirecto: this.likesDirecto,
      totales: this.totales, por: this.por, serie: this.serie, pico: this.pico, picoPlataformas: this.picoPlataformas,
    };
    try {
      fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
      const tmp = this.archivo + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(datos));
      fs.renameSync(tmp, this.archivo);
    } catch { /* no es crítico: la sesión sigue en memoria */ }
  }

  cargar() {
    if (!this.archivo) return;
    try {
      const d = JSON.parse(fs.readFileSync(this.archivo, 'utf8'));
      if (!d || this.ahora() - (d.guardado || 0) > CADUCA) return;
      this.inicio = d.inicio || this.inicio;
      this.eventos = Array.isArray(d.eventos) ? d.eventos.slice(-MAX_EVENTOS) : [];
      this.chat = new Map(d.chat || []);
      this.regalos = new Map(d.regalos || []);
      this.totales = { ...this.totales, ...(d.totales || {}) };
      this.por = Object.fromEntries(Object.entries(d.por || {}).map(([p, t]) => [p, { ...vacio(), ...t }]));
      this.historialRegalos = Array.isArray(d.historialRegalos) ? d.historialRegalos.slice(-MAX_REGALOS) : [];
      this.likesDirecto = d.likesDirecto || 0;
      this.serie = Array.isArray(d.serie) ? d.serie.slice(-MAX_PUNTOS) : [];
      this.pico = d.pico || 0;
      this.picoPlataformas = d.picoPlataformas || {};
      this.ultimoPunto = this.serie.length ? this.serie[this.serie.length - 1].t : 0;
    } catch { /* sin archivo o roto: sesión nueva */ }
  }

  cerrar() { clearTimeout(this.temporizador); this.temporizador = null; this.guardar(); }
}

module.exports = { Sesion, TIPOS_EVENTO, USD_POR_SUB };
