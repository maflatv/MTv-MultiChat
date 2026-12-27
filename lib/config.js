// Configuración del usuario en userdata/config.json. Se escribe entera de una vez (archivo temporal + renombrar)
// para que un cierre a mitad de escritura no la deje rota.
const fs = require('fs');
const path = require('path');
const { PUENTE_POR_DEFECTO } = require('./conectores/kick.js');
const { CLIENT_ID_POR_DEFECTO, puedeModerar } = require('./conectores/twitch-cuenta.js');

// Qué sale en un perfil: una casilla por plataforma y tipo de mensaje. Por defecto, todo.
const PLATAFORMAS = ['twitch', 'youtube', 'tiktok', 'kick'];
const TIPOS = ['mensaje', 'follow', 'donacion', 'suscripcion', 'regalo_subs', 'raid', 'aviso'];
const FILTRO_TODO = Object.fromEntries(PLATAFORMAS.map(p => [p, Object.fromEntries(TIPOS.map(t => [t, true]))]));
const MAX_PERFILES = 20;

const POR_DEFECTO = {
  idioma: 'auto',              // 'auto' (el del sistema) | 'es' | 'en'
  cuentas: {
    // sesion/usuario/clientId: cuenta de Twitch opcional (follows, canjes, avatares e insignias).
    twitch: { activa: false, canal: '', usuario: '', clientId: '', sesion: null },
    // clientId/clientSecret/sesion: cuenta de Google propia del streamer, solo para moderar (la API oficial lo exige).
    youtube: { activa: false, canal: '', usuario: '', clientId: '', clientSecret: '', sesion: null },
    tiktok: { activa: false, canal: '' },
    // modo 'oficial' (inicio de sesión + puente) o 'ventana' (solo app de escritorio).
    kick: { activa: false, modo: 'oficial', canal: '', usuario: '', puente: '', sesion: null },
  },
  // Paneles de OBS (/panel): meta del directo y cuántos puestos tienen los tops.
  panel: {
    top: 10,
    usdPorDiamante: 0.004,     // lo que gana el streamer por cada diamante de TikTok (aprox.; TikTok no publica la cifra exacta)
    meta: { activa: false, tipo: 'seguidores', objetivo: 100, base: 0, titulo: '' }, // tipo: seguidores | monedas | usd | subs | espectadores
  },
  overlay: {
    // Tamaño de la fuente de navegador en OBS (para la vista previa) y del chat dentro de ella.
    fuenteAncho: 450,
    fuenteAlto: 800,
    ancho: 0,                  // ancho del chat en px; 0 = todo el ancho de la fuente
    alto: 0,                   // alto del chat en px; 0 = todo el alto de la fuente
    anclaje: 'abajo-izquierda', // dónde se coloca el chat: (arriba|centro|abajo)-(izquierda|centro|derecha)
    margen: 20,                // separación con el borde de la fuente, en px
    tema: 'tarjetas',          // 'tarjetas' | 'limpio' | 'burbujas' | 'neon' | 'cristal'
    fuente: 'Segoe UI',
    acento: '#a56bff',         // color de los estilos Neón y Cristal y del mensaje destacado
    iconoEstilo: 'color',      // logotipo de la plataforma: 'color' | 'insignia' | 'blanco'
    colorTexto: '#ffffff',     // color del texto de los mensajes
    colorFondo: '#100e18',     // color del fondo de cada mensaje (su transparencia es 'fondo')
    colorNombre: 'usuario',    // 'usuario' (el suyo; si no tiene, el del tema) | 'tema' | 'plataforma' | 'fijo'
    temaNombres: 'vivos',      // paleta de app/comun.js (TEMAS_NOMBRES); cada usuario recibe siempre el mismo color
    nombreFijo: '#c9b8ff',
    grosor: 'normal',          // 'normal' | 'negrita'
    separacion: 'normal',      // 'compacta' | 'normal' | 'amplia'
    tamEmotes: 1.6,            // alto de los emotes respecto al texto
    interlineado: 1.35,        // altura de línea respecto al tamaño de letra (recomendado 1,3–1,5)
    disposicion: 'linea',      // 'linea' (nombre: mensaje) | 'dos' (nombre arriba, mensaje debajo)
    lado: 'izquierda',         // 'izquierda' | 'derecha'
    agrupar: false,            // mensajes seguidos de la misma persona sin repetir nombre ni iconos
    difuminar: false,          // difuminar la parte de arriba del chat
    recortar: 0,               // cortar mensajes de más de N caracteres (0 = no)
    lineas: 0,                 // máximo de líneas por mensaje en pantalla (0 = sin límite)
    ocultarLargos: 0,          // no mostrar mensajes de más de N caracteres (0 = mostrarlos todos)
    opacidad: 1,               // opacidad de todo el chat (1 = sin transparencia)
    contorno: 1,               // contorno del texto para leerlo sobre cualquier fondo: 0 ninguno, 1 fino, 2 grueso
    ocultarComandos: true,     // mensajes que empiezan por "!"
    ocultarBots: true,
    bots: 'nightbot, streamelements, streamlabs, moobot, fossabot, wizebot, botrix, kickbot, sery_bot',
    tamano: 22,                // px del texto del mensaje
    maximo: 12,                // mensajes visibles a la vez
    duracion: 0,               // segundos que se ve cada mensaje; 0 = no desaparecen
    avatar: true,
    plataforma: true,          // icono de la plataforma
    roles: true,               // etiquetas MOD / VIP / SUB
    eventos: true,             // mostrar subs, bits, raids...
    soloEventos: false,
    alinear: 'abajo',          // los mensajes nuevos entran por 'abajo' o por 'arriba'
    fondo: 0.55,               // opacidad del fondo de cada mensaje (0–1)
    animacion: 'deslizar',     // 'deslizar' | 'aparecer' | 'ninguna'
  },
  // Perfiles de chat. El perfil «Principal» es el de siempre: su apariencia está en overlay y alertas, y lo que
  // muestra en filtro (URL /overlay y /alertas sin parámetros). Los demás van en perfiles, cada uno completo:
  // { id, nombre, overlay, alertas, filtro }, con URL /overlay?perfil=<id> y /alertas?perfil=<id>.
  filtro: FILTRO_TODO,
  perfiles: [],
  // Lectura en voz alta (TTS). La lee el dock con las voces de Windows y suena por los altavoces del PC.
  voz: {
    activa: false,
    voz: '',                   // nombre de la voz de Windows; vacío = la predeterminada del idioma de la app
    velocidad: 1,
    tono: 1,
    volumen: 0.8,
    mensajes: true,            // leer el chat
    quienes: 'todos',          // 'todos' | 'subs' (subs, miembros, VIP y mods) | 'mods'
    leerNombre: true,          // "LunaPixel dice: hola"
    eventos: { donacion: true, suscripcion: true, regalo_subs: true, raid: true, follow: false, aviso: false },
    leerMensajeEventos: true,  // el mensaje que acompaña a una donación o una sub
    minimoUsd: 0,              // donaciones por debajo de este importe no se leen
    saltarComandos: true,
    enlaces: 'decir',          // 'decir' (dice "enlace") | 'quitar'
    maxLetras: 200,            // se corta en una palabra a partir de aquí
    cola: 8,                   // mensajes de chat en espera como máximo; los que sobran no se leen (los eventos sí)
    ignorar: '',               // usuarios que nunca se leen, separados por comas
  },
  // Vista del dock. opacidad y encima solo tienen efecto en la app de escritorio (ver el chat sobre el juego).
  // lineas: máximo de líneas por mensaje en el dock (0 = sin límite); un clic despliega el mensaje entero.
  dock: { tamano: 15, lineas: 3, opacidad: 1, encima: false },
  // Overlay de alertas (http://localhost:7390/alertas): una alerta grande cada vez, en cola.
  alertas: {
    tipos: { follow: true, suscripcion: true, regalo_subs: true, donacion: true, raid: true, aviso: false },
    minimoUsd: 0,              // las donaciones por debajo de este importe (en USD aprox.) no salen como alerta
    duracion: 7,               // segundos en pantalla
    estilo: 'neon',            // 'neon' | 'clasico' | 'minimal'
    fuenteAncho: 1920,         // tamaño de la fuente de navegador en OBS (para la vista previa)
    fuenteAlto: 1080,
    posicion: 'centro',        // 'arriba' | 'centro' | 'abajo'
    lado: 'centro',            // 'izquierda' | 'centro' | 'derecha'
    anchoAlerta: 0,            // ancho máximo de la alerta en px; 0 = automático
    tamano: 34,
    acento: '#a56bff',
    fuente: 'Segoe UI',
    mensaje: true,             // mostrar el mensaje que acompaña a la donación o la sub
    // Sonido: generado ('campana' | 'moneda' | 'suave'), 'ninguno', uno de serie ('/sonidos/x.ogg') o uno propio ('/medios/x.mp3').
    sonido: '/sonidos/fanfarria-8bits.ogg',
    volumen: 0.6,
    // Imagen, GIF o vídeo propio ('/medios/x.gif'); vacío = avatar del usuario o imagen del regalo.
    medio: '',
    sonidoVideo: false,        // si el vídeo propio suena (además del sonido de la alerta)
    tamImagen: 2.6,            // tamaño de la imagen o animación, respecto al texto
    entrada: 'rebote',         // 'rebote' | 'aparecer' | 'desde-abajo' | 'desde-arriba' | 'desde-izquierda' | 'desde-derecha' | 'zoom' | 'girar' | 'sacudir' | 'ninguna'
    salida: 'desvanecer',      // 'desvanecer' | 'hacia-arriba' | 'hacia-abajo' | 'zoom' | 'ninguna'
    disposicion: 'derecha',    // dónde va el texto respecto a la imagen: 'derecha' | 'izquierda' | 'debajo' | 'encima' | 'superpuesto'
    alinearTexto: 'izquierda', // 'izquierda' | 'centro' | 'derecha'
    // Sonido e imagen propios de cada tipo de alerta. Vacío = los generales.
    porTipo: {
      follow: { sonido: '', medio: '' }, suscripcion: { sonido: '', medio: '' }, regalo_subs: { sonido: '', medio: '' },
      donacion: { sonido: '', medio: '' }, raid: { sonido: '', medio: '' }, aviso: { sonido: '', medio: '' },
    },
    // Textos propios por tipo. Vacío = texto de la plataforma. Variables: {nombre} {cantidad} {importe} {plataforma}
    plantillas: { follow: '', suscripcion: '', regalo_subs: '', donacion: '', raid: '', aviso: '' },
    // Alerta propia de cada recompensa de puntos (Twitch y Kick). Salen aunque los canjes estén desactivados en 'tipos'.
    // { nombre, medio, sonido, texto, duracion, volumen, tamImagen, disposicion }: lo vacío o a 0 usa lo general.
    // Si el medio es un vídeo y no hay sonido elegido, suena el propio vídeo. Con leer: true, el dock lee el texto del
    // espectador aunque la lectura general esté apagada.
    recompensas: [],
  },
  // Alertas de TikTok para escenas verticales (http://localhost:7390/alertas-tiktok): tarjetas pequeñas que no tapan
  // el juego y una grande para lo importante. Son globales: no dependen de los perfiles.
  alertasTiktok: {
    tipos: { follow: true, likes: true, compartido: true, regalo: true, superfan: true },
    fuenteAncho: 960,          // tamaño de la fuente de navegador en OBS
    fuenteAlto: 294,
    alinear: 'abajo',          // borde de la fuente al que se pegan: 'arriba' | 'abajo'
    escala: 1,
    fuente: 'Segoe UI',
    acento: '#a56bff',         // tarjeta pequeña
    acentoGrande: '#ffc83d',   // tarjeta grande
    cadaLikes: 1000,           // una alerta cada tantos «me gusta» del directo
    regaloMediano: 30,         // diamantes a partir de los que un regalo es mediano o grande
    regaloGrande: 200,
    duracion: 5,               // segundos en pantalla
    duracionGrande: 8,
    volumen: 0.6,
    // Imagen y sonido de cada aviso. Imagen vacía = la del regalo o el avatar.
    medios: { follow: '', likes: '', compartido: '', pequeno: '', mediano: '', grande: '', superfan: '' },
    sonidos: { follow: 'campana', likes: 'suave', compartido: 'ninguno', pequeno: 'moneda', mediano: 'campana', grande: '/sonidos/fanfarria-8bits.ogg', superfan: '/sonidos/fanfarria-8bits.ogg' },
  },
  // Tarjeta fija con el primero que canjea una recompensa de Twitch (http://localhost:7390/primero).
  primero: {
    recompensa: '',            // nombre de la recompensa; vacío = desactivada
    texto: 'Primero',
    medio: '',                 // emote o imagen propia ('/medios/x.png'); vacío = una corona
    acento: '#ffd257',
    colorFondo: '#141528',
    fuente: 'Montserrat',
    fuenteAncho: 344,          // tamaño de la fuente de navegador en OBS
    fuenteAlto: 88,
  },
};

function mezclar(base, cambios) {
  const r = { ...base };
  for (const [k, v] of Object.entries(cambios || {})) {
    if (!(k in base)) continue;
    const objeto = x => x && typeof x === 'object' && !Array.isArray(x);
    // La sesión se guarda o se borra entera; el resto se mezcla campo a campo.
    r[k] = k !== 'sesion' && objeto(base[k]) && objeto(v) ? mezclar(base[k], v) : v;
  }
  return r;
}

const copia = x => JSON.parse(JSON.stringify(x));

// Un perfil guardado, completado con los valores por defecto (por si se guardó con una versión anterior).
function normalizarPerfil(p, usados) {
  if (!p || typeof p !== 'object') return null;
  const id = String(p.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
  if (!id || id === 'principal' || usados.has(id)) return null;
  usados.add(id);
  return {
    id,
    nombre: String(p.nombre || id).slice(0, 40),
    overlay: mezclar(POR_DEFECTO.overlay, p.overlay),
    alertas: mezclar(POR_DEFECTO.alertas, p.alertas),
    filtro: mezclar(FILTRO_TODO, p.filtro),
  };
}

function normalizarPerfiles(lista) {
  const usados = new Set();
  return (Array.isArray(lista) ? lista : []).map(p => normalizarPerfil(p, usados)).filter(Boolean).slice(0, MAX_PERFILES);
}

// "Escena vertical" → "escena-vertical" (sin repetir uno que ya existe).
function idNuevo(nombre, existentes) {
  const base = String(nombre || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'perfil';
  let id = base === 'principal' ? 'principal-2' : base;
  for (let n = 2; existentes.has(id); n++) id = `${base}-${n}`;
  return id;
}

class Config {
  constructor(archivo) {
    this.archivo = archivo;
    let guardada = {};
    try { guardada = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { /* primera vez o archivo dañado */ }
    this.datos = mezclar(POR_DEFECTO, guardada);
    this.datos.perfiles = normalizarPerfiles(this.datos.perfiles);
  }

  // Todos los perfiles, con el Principal primero.
  perfiles() {
    const d = this.datos;
    return [{ id: 'principal', nombre: 'Principal', overlay: d.overlay, alertas: d.alertas, filtro: d.filtro }, ...d.perfiles];
  }

  // Cambia apariencia, filtro o nombre de un perfil. El nombre del Principal no se cambia.
  cambiarPerfil(id, { nombre, overlay, alertas, filtro } = {}) {
    if (id === 'principal') {
      const cambios = {};
      if (overlay) cambios.overlay = overlay;
      if (alertas) cambios.alertas = alertas;
      if (filtro) cambios.filtro = filtro;
      return this.cambiar(cambios);
    }
    const lista = copia(this.datos.perfiles);
    const p = lista.find(x => x.id === id);
    if (!p) throw new Error('Ese perfil ya no existe');
    if (nombre != null && String(nombre).trim()) p.nombre = String(nombre).trim().slice(0, 40);
    if (overlay) p.overlay = mezclar(p.overlay, overlay);
    if (alertas) p.alertas = mezclar(p.alertas, alertas);
    if (filtro) p.filtro = mezclar(p.filtro, filtro);
    this.cambiar({ perfiles: lista });
  }

  // Perfil nuevo: copia de otro (apariencia y filtro), para no empezar de cero.
  crearPerfil({ nombre, desde = 'principal' } = {}) {
    if (this.datos.perfiles.length >= MAX_PERFILES) throw new Error(`Como mucho ${MAX_PERFILES} perfiles`);
    const origen = this.perfiles().find(p => p.id === desde) || this.perfiles()[0];
    const limpio = String(nombre || '').trim().slice(0, 40) || `Perfil ${this.datos.perfiles.length + 2}`;
    const id = idNuevo(limpio, new Set(this.perfiles().map(p => p.id)));
    this.cambiar({ perfiles: [...copia(this.datos.perfiles), { id, nombre: limpio, overlay: copia(origen.overlay), alertas: copia(origen.alertas), filtro: copia(origen.filtro) }] });
    return id;
  }

  borrarPerfil(id) {
    if (id === 'principal') throw new Error('El perfil Principal no se puede borrar');
    this.cambiar({ perfiles: this.datos.perfiles.filter(p => p.id !== id) });
  }

  // Lo que pueden ver las páginas: sin tokens de sesión.
  publica() {
    const copia = JSON.parse(JSON.stringify(this.datos));
    const t = this.datos.cuentas;
    copia.cuentas.twitch.puedeModerar = puedeModerar(t.twitch.sesion);
    copia.cuentas.kick.puedeModerar = !!t.kick.sesion?.moderacion && t.kick.modo !== 'ventana';
    copia.cuentas.youtube.puedeModerar = !!t.youtube.sesion?.refresh_token;
    copia.cuentas.youtube.secretoListo = !!t.youtube.clientSecret;
    delete copia.cuentas.youtube.clientSecret;
    for (const c of Object.values(copia.cuentas)) {
      if ('sesion' in c) { c.conSesion = !!c.sesion?.access_token; delete c.sesion; }
    }
    copia.cuentas.kick.puenteListo = !!(copia.cuentas.kick.puente || PUENTE_POR_DEFECTO);
    copia.cuentas.twitch.clientIdListo = !!(copia.cuentas.twitch.clientId || CLIENT_ID_POR_DEFECTO);
    return copia;
  }

  cambiar(cambios) {
    this.datos = mezclar(this.datos, cambios);
    if ('perfiles' in (cambios || {})) this.datos.perfiles = normalizarPerfiles(this.datos.perfiles);
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.datos, null, 2));
    fs.renameSync(tmp, this.archivo);
  }
}

module.exports = { Config, POR_DEFECTO, FILTRO_TODO, PLATAFORMAS, TIPOS };
