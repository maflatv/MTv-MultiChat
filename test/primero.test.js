// Tarjeta «Primero»: el primero que canjea se queda todo el directo y se vacía con el siguiente.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Primero } = require('../lib/primero.js');

const MIN = 60_000;
const T0 = 1_800_000_000_000;
function nuevo(archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mtv-')), 'primero.json')) {
  const avisos = [];
  const p = new Primero({ archivo, recompensa: () => 'Primero!', avisar: () => avisos.push(p.actual()?.nombre) });
  return { p, avisos, archivo };
}
let n = 0;
const canje = (nombre, fecha, mas = {}) => ({ id: `twitch:canje:${++n}`, plataforma: 'twitch', tipo: 'aviso', recompensa: 'Primero!', autor: { nombre }, fecha, ...mas });

test('el primero no lo reemplaza nadie y solo cuenta su recompensa', () => {
  const { p, avisos } = nuevo();
  p.directo({ inicio: T0 }, T0 + MIN);
  p.registrar(canje('Otra', T0 + MIN, { recompensa: 'Hidrátate' }));
  p.registrar(canje('Kick', T0 + MIN, { plataforma: 'kick' }));
  p.registrar(canje('Prueba', T0 + MIN, { id: 'prueba:canje:1' }));
  assert.equal(p.actual(), null);
  p.registrar(canje('Ana', T0 + 2 * MIN));
  p.registrar(canje('Luis', T0 + 3 * MIN));
  assert.equal(p.actual().nombre, 'Ana');
  assert.deepEqual(avisos, ['Ana']);
});

test('sobrevive a reiniciar la app y a un corte corto del directo', () => {
  const { p, archivo } = nuevo();
  p.directo({ inicio: T0 }, T0 + MIN);
  p.registrar(canje('Ana', T0 + 2 * MIN));
  p.directo({ inicio: T0 }, T0 + 60 * MIN);
  p.directo(null, T0 + 65 * MIN);
  const otra = nuevo(archivo).p;
  assert.equal(otra.actual().nombre, 'Ana');
  otra.directo({ inicio: T0 + 70 * MIN }, T0 + 71 * MIN);
  assert.equal(otra.actual().nombre, 'Ana');
});

test('se vacía al terminar, y el directo siguiente empieza de cero', () => {
  const { p, archivo } = nuevo();
  p.directo({ inicio: T0 }, T0 + 60 * MIN);
  p.registrar(canje('Ana', T0 + 2 * MIN));
  p.directo(null, T0 + 95 * MIN);
  assert.equal(p.actual(), null);
  // Con la app cerrada entre directos tampoco queda el anterior.
  const dia = T0 + 24 * 60 * MIN;
  p.directo({ inicio: dia }, dia + MIN);
  p.registrar(canje('Luis', dia + 2 * MIN));
  const otra = nuevo(archivo).p;
  otra.directo({ inicio: dia * 1 + 24 * 60 * MIN }, dia + 25 * 60 * MIN);
  assert.equal(otra.actual(), null);
});

test('quien canjea antes de que Twitch anuncie el directo sigue siendo el primero', () => {
  const { p } = nuevo();
  p.registrar(canje('Ana', T0 + 10_000));
  p.directo({ inicio: T0 }, T0 + 90_000);
  assert.equal(p.actual().nombre, 'Ana');
});

test('un canje con el canal apagado no cuenta para el directo siguiente', () => {
  const { p } = nuevo();
  p.registrar(canje('Ayer', T0 - 60 * MIN));
  p.registrar(canje('Ana', T0 + 10_000));
  p.directo({ inicio: T0 }, T0 + 90_000);
  assert.equal(p.actual().nombre, 'Ana');
});

test('quitar deja el sitio al siguiente, y la prueba no se guarda', () => {
  const { p, archivo } = nuevo();
  p.registrar(canje('Ana', Date.now()));
  p.quitar();
  assert.equal(p.actual(), null);
  p.registrar(canje('Luis', Date.now() + 5000));
  p.probar('Prueba');
  assert.equal(p.actual().nombre, 'Prueba');
  assert.equal(nuevo(archivo).p.actual().nombre, 'Luis');
  p.finPrueba();
  assert.equal(p.actual().nombre, 'Luis');
});
