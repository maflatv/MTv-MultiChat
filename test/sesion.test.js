// Estadísticas del directo para los paneles de OBS: eventos, tops, totales, meta y espectadores.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Sesion } = require('../lib/sesion.js');
const { crear } = require('../lib/mensaje.js');

const autor = (id, nombre) => ({ id, nombre });
const msg = (id, plataforma, tipo, a, extra = {}) => crear({ id, plataforma, tipo, autor: a, texto: 'hola', ...extra });

test('chat, regalos y totales', () => {
  const s = new Sesion();
  s.registrar(msg('1', 'twitch', 'mensaje', autor('a', 'Ana')));
  s.registrar(msg('2', 'twitch', 'mensaje', autor('a', 'Ana')));
  s.registrar(msg('3', 'tiktok', 'mensaje', autor('b', 'Beto')));
  s.registrar(msg('4', 'tiktok', 'donacion', autor('b', 'Beto'), { titulo: 'Rose ×2 · 2 monedas', importe: { valor: 2, moneda: 'MONEDAS', usd: 0.03 } }));
  s.registrar(msg('5', 'youtube', 'donacion', autor('c', 'Cris'), { importe: { valor: 10, moneda: 'USD', usd: 10 } }));
  s.registrar(msg('6', 'twitch', 'regalo_subs', autor('a', 'Ana'), { cantidad: 5 }));
  s.registrar(msg('7', 'kick', 'follow', autor('d', 'Dani')));
  s.registrar(msg('8', 'twitch', 'raid', autor('e', 'Eli'), { cantidad: 40 }));
  s.registrar(msg('9', 'twitch', 'aviso', autor('x', 'Sistema')));
  const f = s.snapshot();
  assert.equal(f.totales.mensajes, 3);
  assert.equal(f.totales.monedas, 2);
  assert.equal(f.totales.usd, 10.03);
  assert.equal(f.totales.subs, 5);
  assert.equal(f.totales.follows, 1);
  assert.equal(f.totales.raidEspectadores, 40);
  assert.equal(f.topChat[0].nombre, 'Ana');
  assert.equal(f.topChat[0].n, 2);
  // Ana (5 subs ≈ 25 USD) gana a Cris (10 USD) y a Beto.
  assert.deepEqual(f.topRegalos.map(r => r.nombre), ['Ana', 'Cris', 'Beto']);
  // Mensajes y avisos no entran en la lista de eventos; los mensajes sí en el top.
  assert.deepEqual(f.eventos.map(e => e.tipo), ['donacion', 'donacion', 'regalo_subs', 'follow', 'raid']);
});

test('espectadores: pico, media y un punto cada 30 s', () => {
  let t = 1_000_000;
  const s = new Sesion({ ahora: () => t });
  assert.equal(s.muestrear([{ plataforma: 'twitch', espectadores: null }]), false);
  assert.equal(s.muestrear([{ plataforma: 'twitch', espectadores: 10, maximo: 10 }, { plataforma: 'tiktok', espectadores: 5, maximo: 8 }]), true);
  t += 10_000;
  s.muestrear([{ plataforma: 'twitch', espectadores: 20, maximo: 20 }]); // pico nuevo, sin punto nuevo
  t += 30_000;
  s.muestrear([{ plataforma: 'twitch', espectadores: 12, maximo: 20 }]);
  const e = s.snapshot().espectadores;
  assert.equal(e.pico, 20);
  assert.equal(e.serie.length, 2);
  assert.equal(e.media, 14);
  assert.equal(e.picoPlataformas.tiktok, 8);
});

test('meta: progreso por tipo y tope del 100 %', () => {
  const s = new Sesion();
  for (let i = 0; i < 30; i++) s.registrar(msg(`f${i}`, 'tiktok', 'follow', autor(`u${i}`, `U${i}`)));
  assert.equal(s.progreso({ activa: false }, []), null);
  assert.deepEqual(s.progreso({ activa: true, tipo: 'seguidores', objetivo: 100, base: 20 }, []), { tipo: 'seguidores', titulo: '', valor: 50, objetivo: 100, porcentaje: 50 });
  assert.equal(s.progreso({ activa: true, tipo: 'seguidores', objetivo: 10 }, []).porcentaje, 100);
  assert.equal(s.progreso({ activa: true, tipo: 'espectadores', objetivo: 50 }, [{ espectadores: 10 }, { espectadores: 15 }]).valor, 25);
});

test('se guarda, se retoma y caduca; reiniciar pone todo a cero', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sesion-'));
  const archivo = path.join(dir, 'sesion.json');
  let t = 5_000_000;
  const a = new Sesion({ archivo, ahora: () => t });
  a.registrar(msg('1', 'twitch', 'follow', autor('a', 'Ana')));
  a.registrar(msg('2', 'twitch', 'mensaje', autor('a', 'Ana')));
  a.cerrar();
  const b = new Sesion({ archivo, ahora: () => t + 60_000 });
  assert.equal(b.snapshot().totales.follows, 1);
  assert.equal(b.snapshot().topChat[0].nombre, 'Ana');
  const vieja = new Sesion({ archivo, ahora: () => t + 13 * 3600_000 });
  assert.equal(vieja.snapshot().totales.follows, 0);
  b.reiniciar();
  assert.equal(b.snapshot().eventos.length, 0);
  assert.equal(b.snapshot().topChat.length, 0);
  b.cerrar(); a.cerrar(); vieja.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('snapshot separa los datos por plataforma', () => {
  const s = new Sesion({});
  const m = (plataforma, tipo, extra = {}) => ({ id: Math.random() + '', plataforma, tipo, autor: { id: 'a' + plataforma, nombre: 'x' }, ...extra });
  s.registrar(m('twitch', 'mensaje')); s.registrar(m('tiktok', 'follow')); s.registrar(m('tiktok', 'donacion', { importe: { valor: 10, moneda: 'MONEDAS', usd: 0.1 } }));
  const o = s.snapshot({ top: 5 });
  assert.equal(o.totales.mensajes, 1);
  assert.equal(o.plataformas.twitch.totales.mensajes, 1);
  assert.equal(o.plataformas.tiktok.totales.follows, 1);
  assert.equal(o.plataformas.tiktok.totales.monedas, 10);
  assert.equal(o.plataformas.kick.eventos.length, 0);
  assert.equal(o.plataformas.tiktok.eventos.length, 2);
});
