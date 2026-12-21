// Añade los paneles del directo de MTv MultiChat a OBS como "Paneles de navegador personalizados".
// Uso: node tools/instalar-docks-obs.js [--quitar] [--puerto 7390]
// OBS reescribe user.ini al cerrarse: con OBS abierto se perderían los cambios, así que el script se niega.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const args = process.argv.slice(2);
const quitar = args.includes('--quitar');
const puerto = Number(args[args.indexOf('--puerto') + 1]) || 7390;
const PANELES = [
  ['MTv · General', 'vista=todo'], ['MTv · LIVE Studio', 'plataforma=tiktok'],
];
const url = v => `http://127.0.0.1:${puerto}/panel?${v}`;

const archivo = path.join(process.env.APPDATA || '', 'obs-studio', 'user.ini');
if (!fs.existsSync(archivo)) { console.error(`No encuentro ${archivo}`); process.exit(1); }
try {
  if (/obs64\.exe/i.test(execSync('tasklist /FI "IMAGENAME eq obs64.exe" /NH', { encoding: 'utf8' }))) {
    console.error('OBS está abierto. Ciérralo y vuelve a ejecutar el script.'); process.exit(2);
  }
} catch { /* sin tasklist: se sigue */ }

const texto = fs.readFileSync(archivo, 'utf8');
const salto = texto.includes('\r\n') ? '\r\n' : '\n';
const lineas = texto.split(/\r?\n/);
const i = lineas.findIndex(l => l.startsWith('ExtraBrowserDocks='));
let docks = [];
if (i >= 0) { try { docks = JSON.parse(lineas[i].slice('ExtraBrowserDocks='.length)); } catch { console.error('ExtraBrowserDocks no se puede leer; no toco nada.'); process.exit(3); } }

const esNuestro = d => /\/panel\?(vista|plataforma)=/.test(d.url || '') && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(d.url);
let nuevos = docks.filter(d => !esNuestro(d));
if (!quitar) {
  nuevos = nuevos.concat(PANELES.map(([title, v]) => ({ title, url: url(v), uuid: crypto.randomBytes(16).toString('hex') })));
}
if (JSON.stringify(nuevos) === JSON.stringify(docks)) { console.log('Nada que cambiar.'); process.exit(0); }

fs.copyFileSync(archivo, `${archivo}.antes-docks-mtv`);
const linea = `ExtraBrowserDocks=${JSON.stringify(nuevos)}`;
if (i >= 0) lineas[i] = linea;
else {
  const b = lineas.findIndex(l => l.trim() === '[BasicWindow]');
  if (b < 0) { lineas.push('[BasicWindow]', linea); } else lineas.splice(b + 1, 0, linea);
}
fs.writeFileSync(archivo, lineas.join(salto));
console.log(quitar ? 'Paneles de MTv quitados de OBS.' : `Añadidos a OBS: ${PANELES.map(p => p[0]).join(', ')}. Ábrelo y actívalos en Paneles.`);
console.log(`Copia de seguridad: ${archivo}.antes-docks-mtv`);
