// Insignias de suscriptor propias de un canal de Kick (cambian según los meses suscrito).
// Salen de la ficha pública del canal (kick.com/api/v2/channels/<canal>, campo subscriber_badges), que no
// requiere sesión. Si Kick no responde, el chat sigue funcionando con la estrella genérica.
const URL_CANAL = slug => `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`;

// subscriber_badges → [{ meses, img }] ordenado de menos a más meses.
function leerInsignias(cuerpo) {
  return (cuerpo?.subscriber_badges || [])
    .map(b => ({ meses: Number(b.months), img: b.badge_image?.src || '' }))
    .filter(b => Number.isFinite(b.meses) && /^https:\/\//.test(b.img))
    .sort((a, b) => a.meses - b.meses);
}

// La insignia con más meses que no supere los del suscriptor.
function insigniaPara(lista, meses) {
  let mejor = null;
  for (const b of lista || []) if (b.meses <= Math.max(Number(meses) || 1, 1)) mejor = b;
  return mejor;
}

class InsigniasKick {
  constructor() { this.porCanal = new Map(); this.pidiendo = new Set(); }

  async precargar(slug) {
    slug = String(slug || '').toLowerCase();
    if (!slug || this.porCanal.has(slug) || this.pidiendo.has(slug)) return;
    this.pidiendo.add(slug);
    try {
      const control = new AbortController();
      const t = setTimeout(() => control.abort(), 10_000);
      try {
        const r = await fetch(URL_CANAL(slug), { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: control.signal });
        if (r.ok) this.porCanal.set(slug, leerInsignias(await r.json()));
      } finally { clearTimeout(t); }
    } catch { /* sin insignias propias: se queda la genérica */ }
    finally { this.pidiendo.delete(slug); }
  }

  // Añade la insignia de suscriptor del canal al autor del mensaje (si ya se conoce).
  aplicar(m) {
    if (!m || m.tipo !== 'mensaje') return m;
    const slug = String(m.canal || '').toLowerCase();
    if (!this.porCanal.has(slug)) { this.precargar(slug); return m; }
    const a = m.autor;
    if (!a?.roles?.sub || a.roles.fundador) return m;
    const b = insigniaPara(this.porCanal.get(slug), a.meses);
    if (b) a.insignias = [...(a.insignias || []), { img: b.img, tipo: 'sub', titulo: `Suscriptor · ${Math.max(a.meses || 1, 1)} ${a.meses === 1 || !a.meses ? 'mes' : 'meses'}` }];
    return m;
  }
}

module.exports = { InsigniasKick, leerInsignias, insigniaPara };
