// Datos de las alertas verticales y del panel de TikTok: nombres de regalos, historial, «me gusta», compartidos y pruebas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RegalosTikTok } = require('../lib/regalos-tiktok.js');
const { Sesion } = require('../lib/sesion.js');
const { crear } = require('../lib/mensaje.js');
const { pruebaTiktok } = require('../lib/prueba.js');

const regalo = (id, autor, g, monedas = g.diamantes) => crear({
  id, plataforma: 'tiktok', tipo: 'donacion', autor, regalo: g, importe: { valor: monedas, moneda: 'MONEDAS', usd: 0 },
});

test('nombre del regalo: lista de TikTok, diccionario de serie, el original y el genérico', () => {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'regalos-')), 'r.json');
  let hora = 1000;
  const r = new RegalosTikTok({ archivo, ahora: () => hora });
  assert.equal(r.nombre(5655, 'Rose', 'es'), 'Rosa');
  assert.equal(r.nombre(5655, 'Rose', 'en'), 'Rose');
  assert.equal(r.nombre(999999999, 'Nuevo', 'es'), 'Nuevo');
  assert.deepEqual([r.nombre(999999999, '', 'es'), r.nombre(999999999, '', 'en')], ['Regalo', 'Gift']);
  assert.equal(r.nombre('constructor', 'X', 'es'), 'X');
  assert.deepEqual(r.faltan(), ['es', 'en']);
  assert.equal(r.poner('en', { 5655: 'Rose!', malo: 'x' }), true);
  assert.equal(r.poner('en', {}), false);
  assert.equal(new RegalosTikTok({ archivo, ahora: () => hora }).nombre(5655, '', 'en'), 'Rose!');
  assert.deepEqual(r.faltan(), ['es']);
  hora += 8 * 24 * 3600_000;
  assert.deepEqual(r.faltan(), ['es', 'en']);
});

test('historial y cantidad de regalos', () => {
  const s = new Sesion();
  s.registrar(regalo('1', { id: 'a', nombre: 'Ana' }, { id: '5655', nombre: 'Rosa', cantidad: 5, diamantes: 5 }));
  s.registrar(regalo('2', { id: 'b', nombre: 'Beto' }, { id: '11046', nombre: 'Galaxia', cantidad: 1, diamantes: 1000 }));
  const v = s.snapshot().plataformas.tiktok;
  assert.deepEqual([v.totales.regalos, v.totales.monedas], [6, 1005]);
  assert.deepEqual(v.historialRegalos.map(r => [r.nombre, r.regalo.nombre, r.regalo.cantidad]), [['Ana', 'Rosa', 5], ['Beto', 'Galaxia', 1]]);
});

test('me gusta: manda el total del directo; un total mucho menor es otro directo; las pruebas no cuentan', () => {
  const s = new Sesion();
  const likes = (cantidad, total, extra) => s.social({ plataforma: 'tiktok', tipo: 'likes', cantidad, total, ...extra });
  likes(15, 2000); likes(15, 2700);
  assert.equal(s.totales.likes, 2700);
  likes(5, 2690); // llega desordenado
  assert.equal(s.totales.likes, 2700);
  likes(10, 40);
  assert.equal(s.totales.likes, 2740);
  likes(10, 0, { prueba: true });
  s.social({ plataforma: 'tiktok', tipo: 'compartido' });
  assert.deepEqual([s.totales.likes, s.totales.compartidos], [2740, 1]);
});

test('avisos de prueba de cada tipo', () => {
  const nombrar = (id, original) => original;
  for (const c of ['follow', 'pequeno', 'mediano', 'grande', 'superfan']) assert.equal(pruebaTiktok(`tiktok-${c}`, 'es', nombrar).mensaje.plataforma, 'tiktok', c);
  for (const c of ['likes', 'compartido']) assert.equal(pruebaTiktok(`tiktok-${c}`, 'es', nombrar).social.prueba, true, c);
  const d = c => pruebaTiktok(`tiktok-${c}`, 'es', nombrar).mensaje.regalo.diamantes;
  assert.ok(d('pequeno') < 30 && d('mediano') >= 30 && d('mediano') < 200 && d('grande') >= 200);
  assert.equal(pruebaTiktok('follow', 'es', nombrar), null);
});
