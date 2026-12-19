// =====================================================================
//  IA Nativa - App de impresion (Electron, Windows)
//  Impresion nativa RAW (koffi) para termicas ESC/POS  +  modo Documento
//  (driver de Windows / PDF) para el resto. 58mm y 80mm. Realtime + barrido.
//  Reintentos con aviso. Panel de ultimos pedidos. Auto-actualizaciones.
// =====================================================================

globalThis.WebSocket = globalThis.WebSocket || require('ws');

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, Notification } = require('electron');
const path = require('path');
// Los datos (sesion, negocio, impresora, cola sin internet) viven siempre en la misma carpeta,
// aunque cambie el nombre de la app: asi nadie tiene que volver a entrar al actualizar.
app.setName('IA Nativa');
if (app.isPackaged || !process.env.IAN_CARPETA_DATOS) app.setPath('userData', path.join(app.getPath('appData'), 'ia-nativa-impresion'));
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const log = require('electron-log');
const { autoUpdater } = require('electron-updater');
const { createClient } = require('@supabase/supabase-js');
const { printRaw } = require('./printer');
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, REDIRECT_PORT, PANEL_URL } = require('./config');
const guardadoSinInternet = require('./sin-internet/guardado');
const { crearControl } = require('./sin-internet/control');
// Que sale en la comanda y en la cuenta, en que orden y con que estilo. La
// que trae la app es el respaldo: desde la 1.4 se usa la que manda el panel
// (si pasa la prueba), para que los arreglos lleguen sin instalar nada.
const PlantillaApp = require('./plantilla');
const Viva = require('./plantilla-viva').crear(PlantillaApp);
let Plantilla = PlantillaApp;

log.transports.file.level = 'info';
log.transports.console.level = 'info';
Object.assign(console, { log: log.info, info: log.info, warn: log.warn, error: log.error });
autoUpdater.logger = log;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

const REDIRECT_URL = `http://localhost:${REDIRECT_PORT}/callback`;
const UMBRAL_ALERTA = 3;
const fallosNotificados = new Set();

let tray = null, win = null;
let printerName = null;
let restauranteId = null;
let restauranteNombre = '';
let imprimirAqui = false;
let anchoMM = 80;          // 58 o 80
let modo = 'raw';          // 'raw' (termica ESC/POS) o 'documento' (driver/PDF)
let fraccionar = true;     // un ticket (y un corte) por estacion
let logoEscala = 0.6;      // 0.4 / 0.6 / 0.85 del ancho del papel

// Diseno de los dos papeles, por restaurante: { [restauranteId]: { comanda, cuenta } }.
// Va por restaurante porque una misma PC puede cambiar de restaurante, y el
// diseno de uno no tiene por que ser el del otro.
let plantillasPorRest = {};
// Lo que habia antes de las plantillas (estilos, logo y precio en cocina).
// Solo se lee para armar el primer diseno: asi, al actualizar, cada
// restaurante sigue imprimiendo igual que ayer.
let previo = {};
let ventanaDiseno = null;
let logoBuf = null;        // bytes ESC/POS del logo YA convertidos (listos para pegar)
let logoClave = null;      // url|ancho|escala con que se preparo el cache
let logoUrl = null;        // ultima url conocida (para el modo documento)
let ANCHO = 48;            // columnas segun ancho (80mm=48, 58mm=32)

let corriendo = false, pollTimer = null, realtimeChannel = null, nombreTimer = null;
let updateState = { state: 'idle' };
let manualCheck = false;

// Para ver la app sin tocar los datos del PC (pruebas): otra carpeta. Solo fuera del instalador.
if (!app.isPackaged && process.env.IAN_CARPETA_DATOS) app.setPath('userData', process.env.IAN_CARPETA_DATOS);
const userData = app.getPath('userData');
const SESSION_FILE = path.join(userData, 'session.json');
const CONFIG_FILE = path.join(userData, 'config.json');
// La ultima plantilla que mando el panel ({ version, codigo }), para imprimir igual sin internet.
const PLANTILLA_FILE = path.join(userData, 'plantilla-panel.json');
const ICON_PATH = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, 'build', 'icon.png');
// Para probar el modo sin internet sin desconectar el PC: --simular-sin-internet (solo fuera del instalador).
const SIMULAR_SIN_INTERNET = !app.isPackaged && process.argv.includes('--simular-sin-internet');

function colsPorAncho() { return anchoMM === 58 ? 32 : 48; }

// ---------- almacenamiento ----------
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } }
function writeJson(file, obj) { try { fs.writeFileSync(file, JSON.stringify(obj)); } catch (e) { console.error(e); } }

const fileStorage = {
  getItem(key) { const all = readJson(SESSION_FILE); return key in all ? all[key] : null; },
  setItem(key, val) { const all = readJson(SESSION_FILE); all[key] = val; writeJson(SESSION_FILE, all); },
  removeItem(key) { const all = readJson(SESSION_FILE); delete all[key]; writeJson(SESSION_FILE, all); },
};

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: fileStorage },
});
supabase.auth.onAuthStateChange((_e, session) => {
  if (session && session.access_token) supabase.realtime.setAuth(session.access_token);
  sendStatus();
});

function loadConfig() {
  const c = readJson(CONFIG_FILE);
  restauranteId = c.restauranteId ?? null;
  restauranteNombre = c.restauranteNombre ?? '';
  printerName = c.printerName ?? null;
  imprimirAqui = c.imprimirAqui ?? false;
  anchoMM = c.anchoMM ?? 80;
  modo = c.modo ?? 'raw';
  fraccionar = c.fraccionar ?? true;
  logoEscala = c.logoEscala ?? 0.6;
  previo = { estilos: c.estilos, logoActivo: c.logoActivo, logoCocina: c.logoCocina, precioCocina: c.precioCocina };
  plantillasPorRest = c.plantillas || {};
  ANCHO = colsPorAncho();
  cargarPlantillaDelDisco();
  cargarDisenoDelDisco();
}
function saveConfig() {
  const c = readJson(CONFIG_FILE);
  // Los campos viejos (estilos, logoCocina...) se quedan en el archivo sin
  // tocar: si hubiera que volver a la version anterior, siguen ahi.
  Object.assign(c, { restauranteId, restauranteNombre, printerName, imprimirAqui, anchoMM, modo, fraccionar, logoEscala, plantillas: plantillasPorRest });
  writeJson(CONFIG_FILE, c);
}

// ---------- plantillas ----------
const claveRest = () => String(restauranteId || 'general');

/** Diseno vigente de un papel: el del panel si ya se bajo; si no, el de este equipo (la primera vez, con lo de antes). */
function plantillaDe(tipo) {
  const k = claveRest();
  const t = tipo === 'cuenta' ? 'cuenta' : 'comanda';
  if (disenoPanel && disenoPanel[t]) return disenoPanel[t];
  const guardadas = plantillasPorRest[k] || {};
  if (!guardadas[t]) {
    plantillasPorRest[k] = { ...guardadas, [t]: Plantilla.porDefecto(t, previo) };
    saveConfig();
  }
  return Plantilla.normalizar(plantillasPorRest[k][t], t);
}

function guardarPlantilla(tipo, pl) {
  const t = tipo === 'cuenta' ? 'cuenta' : 'comanda';
  const limpia = Plantilla.normalizar(pl, t);
  const k = claveRest();
  plantillasPorRest[k] = { ...(plantillasPorRest[k] || {}), [t]: limpia };
  saveConfig();
  return limpia;
}

// ---------- plantilla del panel ----------
// El panel dice con el diseno que plantilla tiene ({ version, motor }). Si es otra y esta app la sabe usar (mismo
// motor), se baja una vez, se prueba con los papeles de muestra y se guarda en el disco. Si no pasa la prueba, se
// sigue con la de la app. Imprimir nunca espera esto: usa la que ya esta.
function cargarPlantillaDelDisco() {
  const g = readJson(PLANTILLA_FILE);
  if (!g.codigo || Viva.version() === g.version) return;
  if (Viva.usar(g.codigo, g.version)) { Plantilla = Viva.P(); console.log('[plantilla] en uso la del panel', g.version); }
  else { Viva.volverABase(); Plantilla = PlantillaApp; console.warn('[plantilla] la guardada no paso la prueba; se usa la de la app'); }
}

async function actualizarPlantilla(info, auth) {
  if (!info || !info.version || Number(info.motor) !== PlantillaApp.MOTOR) return;
  if (readJson(PLANTILLA_FILE).version === info.version) return;   // ya esta (sirva o no)
  const r = await alPanel('/api/impresion/plantilla?v=' + encodeURIComponent(info.version), { headers: auth }, 8000);
  if (!r.ok) return;
  const p = await r.json();
  if (!p || typeof p.codigo !== 'string' || !p.version) return;
  writeJson(PLANTILLA_FILE, { version: p.version, codigo: p.codigo });
  cargarPlantillaDelDisco();
}

// ---------- diseno del panel (sql/85 del panel) ----------
// Desde la 1.3 el diseno de los tickets vive en el panel (Ajustes > Diseno de los tickets) y lo cambian el dueno y
// la IA. Aqui se baja cada minuto y antes de imprimir si tiene mas de 30 s, y se guarda en el disco para seguir
// imprimiendo igual sin internet. La primera vez, si el negocio no tiene diseno en el panel, se sube el de este
// equipo: asi nadie pierde el que ya tenia.
let disenoPanel = null;      // { comanda, cuenta, logo_escala, partir_por_estacion }
let disenoLeido = 0;
let bajandoDiseno = null;

function cargarDisenoDelDisco() {
  const d = (readJson(CONFIG_FILE).disenoPanel || {})[claveRest()];
  disenoPanel = d ? { ...d, comanda: Plantilla.normalizar(d.comanda, 'comanda'), cuenta: Plantilla.normalizar(d.cuenta, 'cuenta') } : null;
  if (disenoPanel && disenoPanel.logo_escala) logoEscala = disenoPanel.logo_escala;
}

function guardarDisenoEnDisco() {
  const c = readJson(CONFIG_FILE);
  c.disenoPanel = { ...(c.disenoPanel || {}), [claveRest()]: disenoPanel };
  writeJson(CONFIG_FILE, c);
}

// Sin ids (las lineas y espacios tienen uno al azar), para comparar dos disenos.
const sinIds = (pl) => JSON.stringify((pl.bloques || []).map(({ id, ...b }) => b)) + JSON.stringify(pl.cuerpo || {});

/** Lo que este equipo tiene distinto al de fabrica, para subirlo una vez al panel. */
function disenoPropio() {
  const guardadas = plantillasPorRest[claveRest()] || {};
  const papel = (t) => {
    if (!guardadas[t]) return null;
    const pl = Plantilla.normalizar(guardadas[t], t);
    return sinIds(pl) === sinIds(Plantilla.normalizar(Plantilla.porDefecto(t), t)) ? null : pl;
  };
  const comanda = papel('comanda'), cuenta = papel('cuenta');
  const escala = Math.abs((Number(logoEscala) || 0.6) - 0.6) > 0.001 ? logoEscala : null;
  return comanda || cuenta || escala ? { comanda, cuenta, logo_escala: escala } : null;
}

async function tokenSesion() {
  try { const { data } = await supabase.auth.getSession(); return data && data.session ? data.session.access_token : null; } catch { return null; }
}

async function alPanel(ruta, opciones, espera) {
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), espera || 4000);
  try { return await fetch(PANEL_URL + ruta, { ...opciones, signal: ctl.signal }); } finally { clearTimeout(reloj); }
}

function bajarDiseno(espera) {
  if (bajandoDiseno) return bajandoDiseno;
  bajandoDiseno = (async () => {
    if (!restauranteId || SIMULAR_SIN_INTERNET) return;
    const tk = await tokenSesion();
    if (!tk) return;
    const auth = { Authorization: 'Bearer ' + tk };
    const r = await alPanel('/api/impresion/diseno?restaurante_id=' + restauranteId, { headers: auth, cache: 'no-store' }, espera);
    if (!r.ok) return;
    let d = await r.json();
    try { await actualizarPlantilla(d.plantilla, auth); } catch (e) { console.error('[plantilla]', e.message); }
    // Lo de este equipo se sube solo a lo que nadie ha tocado en el panel.
    const propio = disenoPropio();
    const fabrica = d.de_fabrica || { comanda: d.guardado === false, cuenta: d.guardado === false };
    const falta = propio && ((propio.comanda && fabrica.comanda) || (propio.cuenta && fabrica.cuenta) || (propio.logo_escala && d.guardado === false));
    if (falta) {
      const s = await alPanel('/api/impresion/diseno/importar', {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restaurante_id: restauranteId, ...propio }),
      }, 8000);
      if (s.ok) { d = await s.json(); console.log('[diseno] se subio el diseno de este equipo al panel'); }
    }
    const antes = disenoPanel ? disenoPanel.logo_escala : null;
    disenoPanel = {
      comanda: Plantilla.normalizar(d.comanda, 'comanda'),
      cuenta: Plantilla.normalizar(d.cuenta, 'cuenta'),
      logo_escala: Number(d.logo_escala) || 0.6,
      partir_por_estacion: typeof d.partir_por_estacion === 'boolean' ? d.partir_por_estacion : null,
    };
    disenoLeido = Date.now();
    guardarDisenoEnDisco();
    if (antes !== disenoPanel.logo_escala || !logoBuf) { logoEscala = disenoPanel.logo_escala; saveConfig(); logoClave = null; await prepararLogo(logoUrl); }
    sendStatus();
  })().catch((e) => console.error('[diseno]', e.message)).finally(() => { bajandoDiseno = null; });
  return bajandoDiseno;
}

/** Un papel por estacion: lo que diga el panel o, si alla dice "cada equipo", el interruptor de aqui. */
const partirPorEstacion = () => (disenoPanel && typeof disenoPanel.partir_por_estacion === 'boolean' ? disenoPanel.partir_por_estacion : fraccionar);

// El logo se descarga solo si algun papel lo usa.
function logoNecesario() {
  return ['comanda', 'cuenta'].some((t) =>
    plantillaDe(t).bloques.some((b) => b.tipo === 'logo' && b.visible));
}
function getDeviceId() {
  const c = readJson(CONFIG_FILE);
  if (c.deviceId) return c.deviceId;
  c.deviceId = 'win-' + crypto.randomUUID();
  writeJson(CONFIG_FILE, c);
  return c.deviceId;
}

// ---------- ventana + bandeja ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 960, minHeight: 640, show: false, icon: ICON_PATH,
    title: 'IA Nativa', backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
  win.on('blur', () => marcarActividad());
}
// Ventana aparte para disenar: necesita espacio para la lista y la vista
// previa lado a lado, y la principal es angosta a proposito.
function abrirDiseno() {
  if (ventanaDiseno && !ventanaDiseno.isDestroyed()) { ventanaDiseno.show(); ventanaDiseno.focus(); return; }
  ventanaDiseno = new BrowserWindow({
    width: 1100, height: 780, minWidth: 900, minHeight: 600, show: false, icon: ICON_PATH,
    title: 'Diseño de los tickets',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  ventanaDiseno.removeMenu();
  ventanaDiseno.loadFile(path.join(__dirname, 'ui', 'disenar.html'));
  ventanaDiseno.once('ready-to-show', () => ventanaDiseno.show());
  ventanaDiseno.on('closed', () => { ventanaDiseno = null; });
}

function createTray() {
  let icon = nativeImage.createFromPath(ICON_PATH);
  if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('IA Nativa');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: () => win.show() },
    { label: 'Imprimir ticket de prueba', click: () => imprimirPrueba().catch((e) => console.error(e.message)) },
    { label: 'Diseñar comanda y cuenta', click: () => abrirDiseno() },
    { label: 'Buscar actualizaciones', click: () => buscarActualizaciones(true) },
    { type: 'separator' },
    { label: 'Salir', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => win.show());
}

// ---------- login con Google ----------
async function loginGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: REDIRECT_URL, skipBrowserRedirect: true, queryParams: { access_type: 'offline', prompt: 'consent' } },
  });
  if (error) throw error;
  await new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      if (!req.url.startsWith('/callback')) { res.writeHead(404); res.end(); return; }
      const code = new URL(req.url, REDIRECT_URL).searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body style="font-family:sans-serif;text-align:center;padding-top:60px"><h2>Listo</h2><p>Ya puedes cerrar esta pestana y volver a la app.</p></body></html>');
      server.close();
      try { if (!code) throw new Error('No llego el codigo de Google');
        const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
        if (exErr) throw exErr; resolve();
      } catch (e) { reject(e); }
    });
    server.on('error', reject);
    server.listen(REDIRECT_PORT, () => shell.openExternal(data.url));
    setTimeout(() => { try { server.close(); } catch {} reject(new Error('Tiempo agotado en el login')); }, 180000);
  });
}

// ---------- datos ----------
async function getRestaurantes() {
  const { data: links, error } = await supabase.from('Usuarios_Restaurantes').select('restaurante_id');
  if (error) throw error;
  const ids = (links || []).map((l) => l.restaurante_id);
  if (!ids.length) return [];
  const { data: rests, error: e2 } = await supabase.from('Restaurantes').select('id,nombre').in('id', ids);
  if (e2) throw e2;
  return rests || [];
}
// ============ LOGO ============
// Se descarga y se convierte a bytes ESC/POS UNA sola vez (al arrancar y cuando
// cambia la URL). Al imprimir solo se pegan esos bytes: coste cero en el ticket.
const LOGO_CACHE = path.join(userData, 'logo.escpos');
const LOGO_META = path.join(userData, 'logo.json');

// Convierte pixeles BGRA a raster ESC/POS (GS v 0), en bandas para no
// ahogar el buffer de impresoras baratas.
function bitmapAEscPos(bgra, w, h) {
  const wb = Math.ceil(w / 8);
  const bandas = [];
  const ALTO_BANDA = 128;
  for (let y0 = 0; y0 < h; y0 += ALTO_BANDA) {
    const alto = Math.min(ALTO_BANDA, h - y0);
    const data = Buffer.alloc(wb * alto, 0);
    for (let y = 0; y < alto; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y0 + y) * w + x) * 4;
        const b = bgra[i], g = bgra[i + 1], r = bgra[i + 2], a = bgra[i + 3];
        const lum = a < 128 ? 255 : (0.299 * r + 0.587 * g + 0.114 * b);
        if (lum < 160) data[y * wb + (x >> 3)] |= (0x80 >> (x & 7));
      }
    }
    bandas.push(Buffer.from([0x1D, 0x76, 0x30, 0x00, wb & 0xFF, (wb >> 8) & 0xFF, alto & 0xFF, (alto >> 8) & 0xFF]));
    bandas.push(data);
  }
  return Buffer.concat(bandas);
}

async function prepararLogo(url) {
  if (!url || !logoNecesario()) { logoBuf = null; logoClave = null; return; }
  const clave = `${url}|${anchoMM}|${logoEscala}`;
  if (logoClave === clave && logoBuf) return;                 // ya esta listo

  try {                                                       // cache en disco
    const meta = JSON.parse(fs.readFileSync(LOGO_META, 'utf8'));
    if (meta.clave === clave && fs.existsSync(LOGO_CACHE)) {
      logoBuf = fs.readFileSync(LOGO_CACHE); logoClave = clave;
      console.log('Logo cargado del cache'); return;
    }
  } catch {}

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const img = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer()));
    if (img.isEmpty()) throw new Error('formato de imagen no soportado');

    const puntos = anchoMM === 58 ? 384 : 576;                // dots del cabezal
    let ancho = Math.floor((puntos * logoEscala) / 8) * 8;    // multiplo de 8
    ancho = Math.max(64, Math.min(ancho, puntos));
    const chico = img.resize({ width: ancho, quality: 'good' });
    const { width, height } = chico.getSize();

    logoBuf = bitmapAEscPos(chico.toBitmap(), width, height);
    logoClave = clave;
    fs.writeFileSync(LOGO_CACHE, logoBuf);
    fs.writeFileSync(LOGO_META, JSON.stringify({ clave }));
    console.log(`Logo listo (${width}x${height}, ${logoBuf.length} bytes)`);
  } catch (e) {
    console.error('[logo]', e.message);
    logoBuf = null; logoClave = null;                          // se imprime sin logo
  }
}

// El nombre vive en config.json (que sobrevive a las reinstalaciones), asi que
// hay que releerlo de la BD o se queda pegado el viejo para siempre.
async function refrescarNombre() {
  if (!restauranteId) return;
  try {
    const { data, error } = await supabase.from('Restaurantes')
      .select('nombre, logo_url').eq('id', restauranteId).single();
    if (error || !data) return;
    if (data.nombre && data.nombre !== restauranteNombre) {
      restauranteNombre = data.nombre;
      saveConfig();
      console.log('Nombre del restaurante actualizado:', restauranteNombre);
      sendStatus();
    }
    logoUrl = data.logo_url || null;
    await prepararLogo(logoUrl);          // solo descarga/convierte si cambio
  } catch (e) { console.error('[restaurante]', e.message); }
}

async function getPrinters() {
  if (!win) return [];
  try { return (await win.webContents.getPrintersAsync()).map((p) => p.name); } catch { return []; }
}

// ---------- activar / desactivar ----------
async function activarImpresion() {
  if (!restauranteId) throw new Error('Primero elige un restaurante');
  if (!printerName) throw new Error('Primero elige una impresora');
  const deviceId = getDeviceId();
  await supabase.from('Dispositivos').upsert(
    { device_id: deviceId, restaurante_id: restauranteId, nombre: 'PC Windows - ' + os.hostname(), imprime: false, fcm_token: null },
    { onConflict: 'device_id,restaurante_id' });
  await supabase.from('Dispositivos').update({ imprime: false }).eq('restaurante_id', restauranteId).neq('device_id', deviceId);
  await supabase.from('Dispositivos').update({ imprime: true }).eq('restaurante_id', restauranteId).eq('device_id', deviceId);
  await supabase.from('Restaurantes').update({ fcm_token: null }).eq('id', restauranteId);
  await supabase.from('Pedidos_dia').update({ impreso: true }).eq('restaurante_id', restauranteId).eq('impreso', false);
  // Sin esto, al activar esta impresora saldria de golpe todo lo atrasado.
  await supabase.from('Impresiones').update({ estado: 'impreso' })
    .eq('restaurante_id', restauranteId).eq('estado', 'pendiente');
  imprimirAqui = true; saveConfig(); iniciarAgente();
}
async function desactivarImpresion() {
  const deviceId = getDeviceId();
  if (restauranteId) { try { await supabase.from('Dispositivos').update({ imprime: false }).eq('restaurante_id', restauranteId).eq('device_id', deviceId); } catch {} }
  imprimirAqui = false; saveConfig(); detenerAgente();
}

// ---------- agente ----------
function iniciarAgente() {
  detenerAgente();
  if (!(imprimirAqui && restauranteId && printerName)) return;
  realtimeChannel = supabase.channel('impresion-' + restauranteId)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'Pedidos_dia', filter: `restaurante_id=eq.${restauranteId}` }, () => { procesarPendientes('realtime'); if (sinInternet) sinInternet.pedirCopia(); })
    // Documentos que no son un pedido nuevo: adiciones y avisos. Antes no
    // habia donde ponerlos porque solo se podia imprimir algo que fuera un
    // pedido entero.
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'Impresiones', filter: `restaurante_id=eq.${restauranteId}` }, () => procesarImpresiones('realtime'))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') { procesarPendientes('rt-reconnect'); procesarImpresiones('rt-reconnect'); }
    });
  pollTimer = setInterval(() => {
    procesarPendientes('barrido').catch(() => {});
    procesarImpresiones('barrido').catch(() => {});
  }, 10000);
  nombreTimer = setInterval(() => refrescarNombre(), 15 * 60 * 1000);
  refrescarNombre();
  procesarPendientes('arranque');
  procesarImpresiones('arranque');
  sendStatus();
}
function detenerAgente() {
  if (realtimeChannel) { supabase.removeChannel(realtimeChannel); realtimeChannel = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (nombreTimer) { clearInterval(nombreTimer); nombreTimer = null; }
  sendStatus();
}
async function procesarPendientes(origen) {
  if (corriendo || !imprimirAqui || !restauranteId || !printerName) return;
  corriendo = true;
  try {
    const { data, error } = await supabase.from('Pedidos_dia').select('*')
      .eq('restaurante_id', restauranteId).eq('impreso', false)
      .order('created_at', { ascending: true }).limit(50);
    if (error) { console.error('[consulta]', error.message); return; }
    if (!data || !data.length) return;
    console.log(`(${origen}) ${data.length} por imprimir`);
    for (const pedido of data) {
      try {
        await imprimirPedido(pedido);
        const { error: upErr } = await supabase.from('Pedidos_dia').update({ impreso: true }).eq('id', pedido.id);
        if (upErr) console.error('[marcar]', pedido.id, upErr.message);
        else { console.log('Impreso', pedido.id); fallosNotificados.delete(pedido.id); }
      } catch (e) {
        const intentos = (pedido.intentos || 0) + 1;
        try { await supabase.from('Pedidos_dia').update({ intentos }).eq('id', pedido.id); } catch {}
        console.error('[imprimir]', pedido.id, 'intento', intentos, '-', e.message);
        if (intentos >= UMBRAL_ALERTA) notificarProblema(pedido);
      }
    }
  } finally { corriendo = false; pushRecientes(); }
}

// ---------- cola de documentos (adiciones y avisos) ----------
// Mismo patron que procesarPendientes: bandera para no solaparse, acuse a
// la base y aviso al usuario si insiste en fallar. La diferencia es que
// aqui el estado lo confirma la impresora, no quien envio.
let corriendoDocs = false;

async function procesarImpresiones(origen) {
  if (corriendoDocs || !imprimirAqui || !restauranteId || !printerName) return;
  corriendoDocs = true;
  try {
    const desde = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
    const { data, error } = await supabase.from('Impresiones').select('*')
      .eq('restaurante_id', restauranteId).eq('estado', 'pendiente')
      .gte('created_at', desde)        // nada de ayer: ya no le sirve a nadie
      .order('created_at', { ascending: true }).limit(20);
    if (error) { console.error('[docs]', error.message); return; }
    if (!data || !data.length) return;
    console.log(`(${origen}) ${data.length} documento(s) por imprimir`);

    for (const doc of data) {
      try {
        await imprimirDocumentoCola(doc);
        await supabase.rpc('marcar_impresion', { p_id: doc.id, p_ok: true });
        console.log('Impreso doc', doc.id, doc.tipo);
        fallosNotificados.delete('doc-' + doc.id);
      } catch (e) {
        const intentos = (doc.intentos || 0) + 1;
        try {
          await supabase.rpc('marcar_impresion', {
            p_id: doc.id, p_ok: false, p_error: String(e.message || e) });
        } catch {}
        console.error('[doc]', doc.id, 'intento', intentos, '-', e.message);
        if (intentos >= UMBRAL_ALERTA) {
          notificarProblema({ id: 'doc-' + doc.id, numero: doc.tipo });
        }
      }
    }
  } finally { corriendoDocs = false; }
}

// La cola trae el CUERPO del documento, no el ticket armado: la cabecera,
// los estilos, el ancho del rollo y el corte por estacion los sigue
// poniendo esta app, que es la que sabe como se ve el papel aqui.
async function imprimirDocumentoCola(doc) {
  marcarActividad();
  if (doc.tipo === 'aviso') {
    return imprimirPedido({
      id: 'aviso', created_at: doc.created_at, numero: '',
      pedido: doc.contenido, valor: 0, Barrio: '', Direccion: '', nota: '',
      _aviso: true,
    });
  }
  // Una reserva no pertenece a ningun pedido y no lleva precios: se
  // imprime sola, para pegarla donde se arma el salon.
  if (doc.tipo === 'reserva') {
    return imprimirPedido({
      id: 'reserva', created_at: doc.created_at, numero: '',
      pedido: doc.contenido, valor: 0, Barrio: '', Direccion: '', nota: '',
      _aviso: true, _reserva: true,
    });
  }

  // Adicion: se trae el pedido para conservar mesa, ubicacion y codigo, y
  // se cambia el cuerpo por lo agregado. La cocina ya tiene la comanda
  // original; darle el pedido entero la obliga a comparar dos papeles y,
  // peor, invita a prepararlo dos veces.
  const { data: pedido, error } = await supabase.from('Pedidos_dia')
    .select('*').eq('id', doc.pedido_id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!pedido) throw new Error('El pedido de esa adicion ya no existe');

  return imprimirPedido({ ...pedido, pedido: doc.contenido, nota: '', _adicion: true });
}

function notificarProblema(pedido) {
  if (fallosNotificados.has(pedido.id)) return;
  fallosNotificados.add(pedido.id);
  try {
    if (Notification.isSupported()) new Notification({
      title: 'No se pudo imprimir un pedido',
      body: `Pedido de ${pedido.numero || 's/n'}. Revisa la impresora: encendida, con papel y bien conectada.`,
    }).show();
  } catch {}
}
function pushRecientes() { getRecientes().then((r) => { if (win) win.webContents.send('recientes', r); }).catch(() => {}); }
async function getRecientes() {
  if (!restauranteId) return [];
  const { data, error } = await supabase.from('Pedidos_dia')
    .select('id, numero, created_at, valor, impreso, intentos')
    .eq('restaurante_id', restauranteId).order('created_at', { ascending: false }).limit(12);
  if (error) { console.error('[recientes]', error.message); return []; }
  return data || [];
}

// ---------- IMPRESION: dispatch segun modo ----------
// El resumen de la BD separa las estaciones con una linea de tijera. Como la
// impresora corta al final de CADA trabajo, mandamos un trabajo por estacion:
// asi el corte cae solo donde debe y la cocina recibe su parte ya separada.
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

async function imprimirPedido(pedido) {
  marcarActividad();
  // Imprime al instante con el diseño guardado; si está viejo, se pide el nuevo por detrás para el que sigue.
  if (Date.now() - disenoLeido > 30000) bajarDiseno().catch(() => {});
  const nd = pedido._numeroDia != null ? pedido._numeroDia : await numeroDelDia(pedido);
  // Que papel es (comanda o cuenta) lo dice el propio texto; la plantilla
  // de ese papel decide que sale y en que orden.
  const esPDF = /pdf/i.test(printerName || '');
  // Todo el papel se arma antes de mandar nada: si la plantilla del panel falla, se arma entero con la de la app.
  const { salidas, partes } = Viva.conRespaldo((P) => {
    const tipo = P.tipoDe(pedido);
    const pl = P.normalizar(plantillaDe(tipo), tipo);
    const hojas = P.papeles(pedido, pl, { tipo, restauranteNombre, numeroDia: nd }, partirPorEstacion());
    if (!hojas.length) throw new Error('el pedido no dio ningun papel');
    return {
      partes: P.partirPorEstacion(pedido.pedido).length,
      salidas: hojas.map((r) => (modo === 'documento' ? documentoHTML(r, P) : ticketRaw(r, P))),
    };
  });
  for (let n = 0; n < salidas.length; n++) {
    if (modo === 'documento') {
      const parte = partirPorEstacion() && partes > 1 ? (n % partes) + 1 : null;
      await renderYSalida(salidas[n], esPDF, pedido, parte);
    } else {
      printRaw(printerName, salidas[n]);
    }
    if (n < salidas.length - 1) await pausa(400); // aire entre cortes
  }
}

async function imprimirPrueba(tipo = 'comanda', entrega = 'mesa') {
  if (!printerName) throw new Error('Elige una impresora primero');
  await imprimirPedido(Plantilla.muestra(tipo === 'cuenta' ? 'cuenta' : 'comanda', entrega));
}

// ---------- numero del dia ----------

// Numero consecutivo del pedido dentro del dia (como en Android: "Pedido #12")
function inicioDiaBogota(ts) {
  const d = new Date(ts || Date.now());
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return `${f}T05:00:00.000Z`;   // Bogota = UTC-5 fijo
}
async function numeroDelDia(p) {
  if (!restauranteId || !p || !p.created_at || p._aviso) return null;
  try {
    const { count } = await supabase.from('Pedidos_dia')
      .select('id', { count: 'exact', head: true })
      .eq('restaurante_id', restauranteId)
      .gte('created_at', inicioDiaBogota(p.created_at))
      .lte('created_at', p.created_at);
    return count || null;
  } catch { return null; }
}

// ---------- pintor ESC/POS ----------
// El mismo de Android: vive en plantilla.js.
function ticketRaw(renglones, P = Plantilla) {
  return Buffer.from(P.escpos(renglones, colsPorAncho(), logoBuf));
}

// ---------- modo DOCUMENTO (driver de Windows / PDF) ----------
// El mismo HTML de la vista previa. El tamano de letra se calcula para que
// las columnas del papel quepan en el area imprimible (72 mm en 80, 48 en 58).
function documentoHTML(renglones, P = Plantilla) {
  const w = anchoMM === 58 ? '58mm' : '80mm';
  const imprimibleMM = anchoMM === 58 ? 48 : 72;
  const fontPx = (imprimibleMM * 96 / 25.4) / colsPorAncho() / 0.6;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin:0; }
    html,body { margin:0; padding:0; }
    body { width:${w}; display:flex; justify-content:center; padding-top:4px; }
    ${P.estilosPapel(anchoMM, fontPx)}
  </style></head><body>${P.paginaHTML(renglones, { anchoMM, logoUrl, logoEscala })}</body></html>`;
}
async function renderYSalida(html, esPDF, pedido, parte) {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: false } });
  try {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const widthMicro = (anchoMM === 58 ? 58 : 80) * 1000;
    let hPx = 400;
    try { hPx = await w.webContents.executeJavaScript('Math.ceil(document.body.scrollHeight)'); } catch {}
    // Alto ajustado al contenido (+4mm de respiro)
    const heightMicro = Math.max(20000, Math.round((hPx / 96) * 25400) + 4000);

    if (esPDF) {
      const pdf = await w.webContents.printToPDF({
        printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 },
        pageSize: { width: widthMicro, height: heightMicro },
      });
      const sufijo = parte ? `_parte${parte}` : '';
      const out = path.join(app.getPath('documents'), `ticket_${pedido.id || Date.now()}${sufijo}.pdf`);
      fs.writeFileSync(out, pdf);
      await shell.openPath(out);
    } else {
      await new Promise((resolve, reject) => {
        w.webContents.print(
          { silent: true, printBackground: true, deviceName: printerName, margins: { marginType: 'none' }, pageSize: { width: widthMicro, height: heightMicro } },
          (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'La impresora rechazo el trabajo')))
        );
      });
    }
  } finally { try { w.destroy(); } catch {} }
}

// ---------- auto-actualizaciones ----------
function sendUpdate(u) { updateState = u; if (win) win.webContents.send('update', u); }
function buscarActualizaciones(manual = false) {
  if (!app.isPackaged) { if (manual) sendUpdate({ state: 'none', manual: true }); return; }
  manualCheck = manual;
  autoUpdater.checkForUpdates().catch((e) => { sendUpdate({ state: 'error', manual, message: String(e && e.message || e) }); manualCheck = false; });
}
function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking', manual: manualCheck }));
  autoUpdater.on('update-available', (info) => { sendUpdate({ state: 'available', version: info.version }); manualCheck = false; });
  autoUpdater.on('update-not-available', () => { sendUpdate({ state: 'none', manual: manualCheck }); manualCheck = false; });
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => { actualizacionLista = info.version; sendUpdate({ state: 'ready', version: info.version }); });
  autoUpdater.on('error', (err) => { sendUpdate({ state: 'error', manual: manualCheck, message: String(err && err.message || err) }); manualCheck = false; });
  // Solo para probar la actualizacion en este PC: otra fuente local y menos espera.
  const fuentePrueba = process.env.IAN_ACTUALIZAR_DESDE;
  if (fuentePrueba && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(fuentePrueba)) {
    autoUpdater.setFeedURL({ provider: 'generic', url: fuentePrueba });
    QUIETO_MS = 5000;
  }
  buscarActualizaciones(false);
  setInterval(() => buscarActualizaciones(false), 3 * 60 * 60 * 1000);
  setInterval(instalarSiEstaQuieto, QUIETO_MS < 60000 ? 5000 : 60 * 1000);
}

// ---------- actualizacion sin preguntas ----------
// La version nueva baja sola. Se instala sin ventanas ni pasos en un momento quieto:
// nada imprimiendo hace 3 min, nadie usando la ventana, con internet y sin pedidos
// por enviar. La app se cierra y vuelve a abrir sola en unos segundos; lo que llegue
// mientras tanto se imprime al volver (queda con impreso = false). Si el PC se apaga
// antes, se instala al apagar (autoInstallOnAppQuit).
let actualizacionLista = null;
let ultimaActividad = Date.now();
let QUIETO_MS = 3 * 60 * 1000;
function marcarActividad() { ultimaActividad = Date.now(); }
const MARCA_ACTUALIZACION = () => path.join(userData, 'actualizacion.json');
function instalarSiEstaQuieto() {
  if (!actualizacionLista) return;
  if (Date.now() - ultimaActividad < QUIETO_MS) return;
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) return;
  const est = sinInternet ? sinInternet.estado() : null;
  if (est && (est.online === false || est.porEnviar > 0)) return;
  instalarActualizacion();
}
function instalarActualizacion() {
  try {
    fs.writeFileSync(MARCA_ACTUALIZACION(), JSON.stringify({ version: actualizacionLista, oculta: !(win && !win.isDestroyed() && win.isVisible()), en: Date.now() }));
  } catch {}
  log.info('[actualizacion] instalando ' + actualizacionLista + ' sin preguntas');
  app.isQuitting = true;
  autoUpdater.quitAndInstall(true, true);
}
// Al volver de una actualizacion: la ventana queda como estaba y se avisa la version nueva.
function leerMarcaActualizacion() {
  try {
    const m = JSON.parse(fs.readFileSync(MARCA_ACTUALIZACION(), 'utf8'));
    fs.unlinkSync(MARCA_ACTUALIZACION());
    return Date.now() - m.en < 15 * 60 * 1000 ? m : null;
  } catch { return null; }
}

// ---------- estado hacia la UI ----------
async function sendStatus() {
  if (!win) return;
  // La sesion se lee del disco (getSession): sin internet tambien se sabe quien esta conectado.
  let email = null;
  try { const { data } = await supabase.auth.getSession(); email = data && data.session && data.session.user ? data.session.user.email : null; } catch {}
  win.webContents.send('status', {
    loggedIn: !!email, email, restauranteId, restauranteNombre, printerName, imprimirAqui,
    anchoMM, modo, fraccionar: partirPorEstacion(), fraccionarDelPanel: !!(disenoPanel && typeof disenoPanel.partir_por_estacion === 'boolean'), logoEscala,
    logoActivo: logoNecesario(), logoListo: !!logoBuf, logoUrl,
    running: !!realtimeChannel, version: app.getVersion(),
  });
}

// La ventana de diseno trabaja sobre el restaurante elegido: si cambia,
// tiene que recargar sus dos papeles.
function avisarDiseno() {
  if (ventanaDiseno && !ventanaDiseno.isDestroyed()) ventanaDiseno.webContents.send('plantillas-cambio');
}

// ---------- IPC ----------
ipcMain.handle('login', async () => { await loginGoogle(); await sendStatus(); });
ipcMain.handle('logout', async () => { detenerAgente(); imprimirAqui = false; saveConfig(); try { await supabase.auth.signOut(); } catch {} await sendStatus(); });
ipcMain.handle('getRestaurantes', async () => getRestaurantes());
ipcMain.handle('getPrinters', async () => getPrinters());
ipcMain.handle('selectRestaurante', async (_e, r) => {
  restauranteId = r.id; restauranteNombre = r.nombre; saveConfig();
  cargarDisenoDelDisco(); disenoLeido = 0; bajarDiseno();
  if (imprimirAqui) iniciarAgente(); else refrescarNombre();
  avisarDiseno();
  if (sinInternet) sinInternet.cambioNegocio();
  await sendStatus();
});
ipcMain.handle('selectPrinter', async (_e, name) => { printerName = name; saveConfig(); if (imprimirAqui) iniciarAgente(); await sendStatus(); });
ipcMain.handle('selectAncho', async (_e, mm) => { anchoMM = Number(mm) === 58 ? 58 : 80; ANCHO = colsPorAncho(); saveConfig(); avisarDiseno(); await sendStatus(); });
ipcMain.handle('selectFraccionar', async (_e, v) => { fraccionar = !!v; saveConfig(); await sendStatus(); });
// El logo se muestra u oculta desde el diseno de cada papel; aqui solo se
// elige el tamano.
ipcMain.handle('setLogo', async (_e, { escala }) => {
  if (escala !== undefined) logoEscala = Number(escala);
  saveConfig();
  logoClave = null;                       // fuerza re-preparar con el tamano nuevo
  await prepararLogo(logoUrl);
  avisarDiseno();
  await sendStatus();
});

// ---------- diseno de la comanda y la cuenta ----------
// El diseno se hace en el panel desde la 1.3; la ventana vieja queda solo si no hay panel.
ipcMain.handle('abrirDiseno', async () => shell.openExternal(PANEL_URL + '/panel/impresion'));

ipcMain.handle('getPlantillas', async () => {
  // Sin el agente corriendo nadie ha leido el logo todavia; la vista previa
  // lo necesita para mostrarse como va a salir.
  if (!logoUrl && restauranteId) await refrescarNombre();
  return {
    comanda: plantillaDe('comanda'),
    cuenta: plantillaDe('cuenta'),
    contexto: { restauranteId, restauranteNombre, logoUrl, logoEscala, anchoMM, printerName, fraccionar },
  };
});

ipcMain.handle('setPlantilla', async (_e, { tipo, plantilla }) => {
  const usabaLogo = logoNecesario();
  const guardada = guardarPlantilla(tipo, plantilla);
  // Mostrar u ocultar el logo cambia si hay que descargarlo.
  if (usabaLogo !== logoNecesario()) { logoClave = null; await prepararLogo(logoUrl); }
  await sendStatus();
  return guardada;
});

ipcMain.handle('restaurarPlantilla', async (_e, tipo) => {
  // "Como venia de fabrica", no la migracion: es la salida para quien se
  // enredo con el diseno y quiere empezar de cero.
  const t = tipo === 'cuenta' ? 'cuenta' : 'comanda';
  return guardarPlantilla(t, Plantilla.porDefecto(t));
});

ipcMain.handle('testPrintPlantilla', async (_e, { tipo, entrega }) => { await imprimirPrueba(tipo, entrega); });

ipcMain.handle('selectModo', async (_e, m) => { modo = m === 'documento' ? 'documento' : 'raw'; saveConfig(); await sendStatus(); });
ipcMain.handle('activar', async () => { await activarImpresion(); await sendStatus(); });
ipcMain.handle('desactivar', async () => { await desactivarImpresion(); await sendStatus(); });
ipcMain.handle('testPrint', async () => { await imprimirPrueba(); });
ipcMain.handle('getRecientes', async () => getRecientes());
ipcMain.handle('reimprimir', async (_e, id) => {
  fallosNotificados.delete(id);
  const { error } = await supabase.from('Pedidos_dia').update({ impreso: false, intentos: 0 }).eq('id', id);
  if (error) throw error;
  procesarPendientes('reimprimir');
});
ipcMain.handle('getStatus', async () => { await sendStatus(); if (win) win.webContents.send('update', updateState); });
ipcMain.handle('checkUpdate', async () => buscarActualizaciones(true));
ipcMain.handle('abrirPanel', async () => shell.openExternal(PANEL_URL + '/panel'));

// ---------- sin internet ----------
// Un pedido tomado aqui se imprime con el mismo diseno de siempre; su numero es el de la cola ("S-3").
let sinInternet = null;
function iniciarSinInternet() {
  sinInternet = crearControl({
    guardado: guardadoSinInternet.crear(path.join(userData, 'sin-internet')),
    panelUrl: SIMULAR_SIN_INTERNET ? 'http://127.0.0.1:9' : PANEL_URL,
    supabaseUrl: SUPABASE_URL,
    supabaseKey: SUPABASE_PUBLISHABLE_KEY,
    supabase,
    negocio: () => restauranteId,
    imprimir: (p) => imprimirPedido(p),
    numeroDe: async (id) => {
      const { data } = await supabase.from('Pedidos_dia').select('id, created_at').eq('id', id).maybeSingle();
      return data ? numeroDelDia(data) : null;
    },
    avisar: (tipo, datos) => { if (win && !win.isDestroyed()) win.webContents.send(tipo, datos); },
    log: { info: log.info, warn: log.warn },
  });
  sinInternet.iniciar();
}
ipcMain.handle('sinInternet', async () => (sinInternet ? sinInternet.estado() : null));
ipcMain.handle('copiaSinInternet', async () => (sinInternet ? sinInternet.copia() : null));
ipcMain.handle('crearSinInternet', async (_e, d) => sinInternet.crearPedido(d));
ipcMain.handle('reimprimirSinInternet', async (_e, id) => sinInternet.reimprimir(id));
ipcMain.handle('reintentarSinInternet', async (_e, id) => sinInternet.reintentar(id));
ipcMain.handle('quitarSinInternet', async (_e, id) => sinInternet.quitar(id));
ipcMain.handle('bajarCopia', async () => sinInternet.bajarCopia());
ipcMain.handle('imprimirCuentaSinInternet', async (_e, d) => sinInternet.imprimirCuenta(d));
ipcMain.handle('cerrarMesaSinInternet', async (_e, d) => sinInternet.cerrarMesa(d));
ipcMain.handle('installUpdate', async () => { if (actualizacionLista) instalarActualizacion(); });

// ---------- arranque ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(async () => {
    app.setAppUserModelId('cloud.ianativa.impresion');
    loadConfig();
    createWindow();
    createTray();
    if (app.isPackaged) {
      // Abre sola al prender el PC, oculta en la bandeja. Con nombre fijo: las versiones viejas
      // se anotaban con otros nombres y apuntaban al .exe anterior; esas entradas se quitan.
      app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'], name: 'IA Nativa' });
      for (const viejo of ['ELECTRON.APP.IA NATIVA IMPRESION', 'ELECTRON.APP.IA NATIVA', 'cloud.ianativa.impresion']) {
        try { app.setLoginItemSettings({ openAtLogin: false, name: viejo }); } catch {}
      }
    }
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session && session.access_token) supabase.realtime.setAuth(session.access_token);
      if (session && imprimirAqui && restauranteId && printerName) iniciarAgente();
    } catch (e) { console.error(e); }
    const vuelta = leerMarcaActualizacion();
    if (vuelta) setTimeout(() => sendUpdate({ state: 'instalada', version: vuelta.version }), 1500);
    if (!process.argv.includes('--hidden') && !(vuelta && vuelta.oculta)) win.show();
    sendStatus();
    setupUpdater();
    iniciarSinInternet();
    bajarDiseno();
    setInterval(() => bajarDiseno(), 60000);
  });
  app.on('window-all-closed', () => {});
}
