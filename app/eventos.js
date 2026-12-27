// Conexión única con el servidor, compartida por todas las páginas de MultiChat abiertas en el mismo navegador.
// El navegador de OBS solo admite 6 conexiones por dirección: si cada fuente y cada panel abriera la suya,
// no quedarían libres para descargar imágenes, vídeos y sonidos.
/* global self, EventSource, fetch */

const paginas = new Map(); // puerto → eventos en espera mientras llega su estado inicial (null = al día)
let es = null;
let lista = false; // la conexión está abierta y ya llegó el estado inicial

const pasar = (puerto, d) => puerto.postMessage(d);

function abrir() {
  es = new EventSource('/api/eventos');
  es.onopen = () => { for (const p of paginas.keys()) pasar(p, { tipo: 'abierta' }); };
  es.onerror = () => {
    lista = false;
    for (const p of paginas.keys()) pasar(p, { tipo: 'caida' });
    if (es.readyState === 2) { es.close(); setTimeout(abrir, 2000); }
  };
  es.onmessage = e => {
    const inicio = JSON.parse(e.data).ev === 'inicio';
    if (inicio) lista = true;
    for (const [p, espera] of paginas) {
      if (inicio) paginas.set(p, null);
      if (inicio || !espera) pasar(p, { tipo: 'evento', datos: e.data });
      else espera.push({ n: Number(e.lastEventId) || 0, datos: e.data });
    }
  };
}

// Una página que llega con la conexión ya abierta pide el estado actual y después recibe solo lo posterior a él.
async function ponerAlDia(puerto) {
  try {
    const { n, inicio } = await (await fetch('/api/estado', { cache: 'no-store' })).json();
    const espera = paginas.get(puerto);
    if (!espera) return; // se cerró, o ya recibió el estado por una reconexión
    paginas.set(puerto, null);
    pasar(puerto, { tipo: 'abierta' });
    pasar(puerto, { tipo: 'evento', datos: JSON.stringify(inicio) });
    for (const x of espera) if (x.n > n) pasar(puerto, { tipo: 'evento', datos: x.datos });
  } catch {
    // Si el servidor se cayó, el estado llegará al reconectar; si sigue en pie, se vuelve a pedir.
    setTimeout(() => { if (paginas.get(puerto) && lista) ponerAlDia(puerto); }, 1000);
  }
}

self.onconnect = e => {
  const puerto = e.ports[0];
  paginas.set(puerto, []);
  puerto.onmessage = m => { if (m.data === 'adios') paginas.delete(puerto); };
  pasar(puerto, { tipo: 'hola' });
  if (!es) abrir();
  else if (lista) ponerAlDia(puerto);
};
