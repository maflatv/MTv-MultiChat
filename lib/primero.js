// Tarjeta «Primero» (/primero): el primer espectador de Twitch que canjea la recompensa elegida se queda en pantalla
// todo el directo. Se guarda en disco, así que sobrevive a cerrar la app o un corte, y se vacía sola con el siguiente.
const fs = require('fs');
const path = require('path');

// Un directo que vuelve antes de este tiempo es el mismo (OBS se cerró, se cayó Internet…).
const PAUSA = 30 * 60_000;
const MAX = 50;
const PRUEBA = 30_000;

const igual = (a, b) => {
  const n = t => String(t || '').normalize('NFKC').trim().toLowerCase();
  return !!n(a) && n(a) === n(b);
};

class Primero {
  // recompensa(): nombre de la recompensa configurada. avisar(): algo cambió en pantalla.
  constructor({ archivo, recompensa, avisar = () => {} }) {
    Object.assign(this, { archivo, recompensa, avisar });
    // desde: los canjes anteriores ya no cuentan. visto: última vez que se supo que el directo seguía.
    this.datos = { desde: 0, visto: 0, canjes: [] };
    try {
      const d = JSON.parse(fs.readFileSync(archivo, 'utf8'));
      if (Array.isArray(d.canjes)) this.datos = { desde: Number(d.desde) || 0, visto: Number(d.visto) || 0, canjes: d.canjes.filter(c => c?.nombre && c.fecha) };
    } catch { /* primera vez o archivo dañado */ }
    this.prueba = null;
  }

  actual() {
    if (this.prueba) return this.prueba;
    const c = this.datos.canjes.find(x => x.fecha >= this.datos.desde);
    return c ? { nombre: c.nombre, fecha: c.fecha } : null;
  }

  // Aplica un cambio, lo guarda y avisa solo si cambia quién sale.
  cambiar(hacer) {
    const antes = this.actual()?.nombre;
    hacer();
    this.datos.canjes = this.datos.canjes.filter(c => c.fecha >= this.datos.desde).sort((a, b) => a.fecha - b.fecha).slice(0, MAX);
    try {
      fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
      fs.writeFileSync(this.archivo + '.tmp', JSON.stringify(this.datos));
      fs.renameSync(this.archivo + '.tmp', this.archivo);
    } catch { /* se sigue en memoria */ }
    if (this.actual()?.nombre !== antes) this.avisar();
  }

  registrar(m) {
    if (m.plataforma !== 'twitch' || m.tipo !== 'aviso' || String(m.id).startsWith('prueba:')) return;
    if (!m.autor?.nombre || !igual(m.recompensa, this.recompensa())) return;
    this.cambiar(() => this.datos.canjes.push({ nombre: m.autor.nombre, fecha: m.fecha || Date.now() }));
  }

  // Lo que dice Twitch cada minuto: { inicio } con directo, null sin él.
  directo(d, ahora = Date.now()) {
    const { visto, desde } = this.datos;
    const seguido = visto && (d ? d.inicio : ahora) - visto <= PAUSA;
    if (d) this.cambiar(() => { if (!seguido && d.inicio > desde) this.datos.desde = d.inicio; this.datos.visto = ahora; });
    // Terminó de verdad: se vacía, para que no salga el de ayer al empezar el próximo.
    else if (visto && !seguido) this.cambiar(() => { this.datos.desde = Math.max(desde, visto + 1); this.datos.visto = 0; });
  }

  // El siguiente que canjee pasa a ser el primero.
  quitar() {
    this.finPrueba();
    this.cambiar(() => { this.datos.desde = Date.now() + 1; });
  }

  probar(nombre) {
    clearTimeout(this.reloj);
    this.prueba = { nombre, fecha: Date.now(), prueba: true };
    this.reloj = setTimeout(() => this.finPrueba(), PRUEBA);
    this.reloj.unref?.();
    this.avisar();
  }

  finPrueba() {
    clearTimeout(this.reloj);
    if (!this.prueba) return;
    this.prueba = null;
    this.avisar();
  }
}

module.exports = { Primero, PAUSA };
