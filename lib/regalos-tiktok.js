// Nombres de los regalos de TikTok en el idioma de la app.
// TikTok manda el nombre en un idioma que no siempre es el del streamer. La lista completa de regalos (id → nombre)
// se pide desde la propia página del directo, una vez por semana y por idioma, y se guarda en userdata/regalos-tiktok.json.
// Mientras no la hay se usa el diccionario español de serie; si tampoco está el regalo, el nombre que mandó TikTok.
const fs = require('fs');
const path = require('path');

const IDIOMAS = ['es', 'en'];
const CADUCA = 7 * 24 * 3600_000;
const DE_SERIE = { es: require('./regalos-tiktok-es.json') };

// Se ejecuta dentro de la página de TikTok: la lista ocupa varios MB, así que se reduce allí a { id: nombre }.
const guion = idioma => `(async () => {
  const r = await fetch('https://webcast.tiktok.com/webcast/gift/list/?aid=1988&app_language=${idioma}&webcast_language=${idioma}&app_name=tiktok_web&device_platform=web_pc', { credentials: 'include' });
  const j = await r.json();
  return Object.fromEntries((j?.data?.gifts || []).map(g => [String(g.id), String(g.name || '').trim()]));
})()`;

class RegalosTikTok {
  constructor({ archivo = null, ahora = Date.now } = {}) {
    this.archivo = archivo;
    this.ahora = ahora;
    this.listas = {};       // idioma → { fecha, nombres: { id: nombre } }
    this.pidiendo = false;
    try {
      const d = JSON.parse(fs.readFileSync(archivo, 'utf8'));
      for (const i of IDIOMAS) if (d?.[i]?.nombres && typeof d[i].nombres === 'object') this.listas[i] = d[i];
    } catch { /* primera vez */ }
  }

  nombre(id, original = '', idioma = 'es') {
    const clave = String(id || '');
    const propio = lista => (lista && Object.hasOwn(lista, clave) ? lista[clave] : '');
    return propio(this.listas[idioma]?.nombres) || propio(DE_SERIE[idioma]) || original || (idioma === 'en' ? 'Gift' : 'Regalo');
  }

  faltan() { return IDIOMAS.filter(i => !this.listas[i] || this.ahora() - (this.listas[i].fecha || 0) > CADUCA); }

  poner(idioma, crudos) {
    const nombres = {};
    for (const [id, n] of Object.entries(crudos || {})) if (/^\d+$/.test(id) && typeof n === 'string' && n) nombres[id] = n.slice(0, 80);
    if (!IDIOMAS.includes(idioma) || !Object.keys(nombres).length) return false;
    this.listas[idioma] = { fecha: this.ahora(), nombres };
    if (this.archivo) {
      try {
        fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
        const tmp = this.archivo + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(this.listas));
        fs.renameSync(tmp, this.archivo);
      } catch { /* sigue en memoria */ }
    }
    return true;
  }

  // ejecutar(codigo): corre el código en la página del directo y devuelve su resultado. Nunca lanza: sin lista, todo sigue igual.
  async actualizar(ejecutar) {
    if (this.pidiendo) return;
    this.pidiendo = true;
    try {
      for (const i of this.faltan()) {
        try { this.poner(i, await ejecutar(guion(i))); } catch { /* se intentará en la próxima conexión */ }
      }
    } finally { this.pidiendo = false; }
  }
}

module.exports = { RegalosTikTok, IDIOMAS };
