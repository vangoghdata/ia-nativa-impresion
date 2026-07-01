// =====================================================================
//  IA Nativa - App de impresion (Electron, Windows)
//  - Login con Google (sesion persistente).
//  - El dueño elige su restaurante y su impresora USB.
//  - Realtime + barrido de respaldo. Columna impreso evita perder/duplicar.
//  - Impresion nativa (winspool via koffi): sin PowerShell, mas rapida.
//  - Auto-actualizaciones (electron-updater) + logs (electron-log).
//  - Vive en la bandeja y arranca con Windows.
// =====================================================================

// WebSocket para que Realtime funcione en el proceso main de Electron
globalThis.WebSocket = globalThis.WebSocket || require('ws');

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const log = require('electron-log');
const { autoUpdater } = require('electron-updater');
const { createClient } = require('@supabase/supabase-js');
const { printRaw } = require('./printer');
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, REDIRECT_PORT } = require('./config');

// ---- logs a archivo + consola (utiles para dar soporte a los clientes) ----
log.transports.file.level = 'info';
log.transports.console.level = 'info';
Object.assign(console, { log: log.info, info: log.info, warn: log.warn, error: log.error });
autoUpdater.logger = log;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

const REDIRECT_URL = `http://localhost:${REDIRECT_PORT}/callback`;
const ANCHO = 48;

let tray = null;
let win = null;

let printerName = null;
let restauranteId = null;
let restauranteNombre = '';
let imprimirAqui = false;

let corriendo = false;
let pollTimer = null;
let realtimeChannel = null;
let updateState = { state: 'idle' };

const UMBRAL_ALERTA = 3;              // tras 3 fallos, avisa (pero sigue reintentando)
const fallosNotificados = new Set();  // para no repetir la notificacion del mismo pedido

const userData = app.getPath('userData');
const SESSION_FILE = path.join(userData, 'session.json');
const CONFIG_FILE = path.join(userData, 'config.json');
const ICON_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(__dirname, 'build', 'icon.png');

// ---------- almacenamiento en archivo ----------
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

// ---------- config local ----------
function loadConfig() {
  const c = readJson(CONFIG_FILE);
  restauranteId = c.restauranteId ?? null;
  restauranteNombre = c.restauranteNombre ?? '';
  printerName = c.printerName ?? null;
  imprimirAqui = c.imprimirAqui ?? false;
}
function saveConfig() {
  const c = readJson(CONFIG_FILE);
  c.restauranteId = restauranteId;
  c.restauranteNombre = restauranteNombre;
  c.printerName = printerName;
  c.imprimirAqui = imprimirAqui;
  writeJson(CONFIG_FILE, c);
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
    width: 470, height: 700, resizable: false, show: false, icon: ICON_PATH,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
}

function createTray() {
  let icon = nativeImage.createFromPath(ICON_PATH);
  if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('IA Nativa - Impresion');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: () => win.show() },
    { label: 'Imprimir ticket de prueba', click: () => imprimirPrueba().catch((e) => console.error(e.message)) },
    { label: 'Buscar actualizaciones', click: () => buscarActualizaciones() },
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
      res.end('<html><body style="font-family:sans-serif;text-align:center;padding-top:60px">'
        + '<h2>Listo</h2><p>Ya puedes cerrar esta pestana y volver a la app.</p></body></html>');
      server.close();
      try {
        if (!code) throw new Error('No llego el codigo de Google');
        const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
        if (exErr) throw exErr;
        resolve();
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

  imprimirAqui = true;
  saveConfig();
  iniciarAgente();
}

async function desactivarImpresion() {
  const deviceId = getDeviceId();
  if (restauranteId) {
    try { await supabase.from('Dispositivos').update({ imprime: false }).eq('restaurante_id', restauranteId).eq('device_id', deviceId); } catch {}
  }
  imprimirAqui = false;
  saveConfig();
  detenerAgente();
}

// ---------- agente: realtime + barrido ----------
function iniciarAgente() {
  detenerAgente();
  if (!(imprimirAqui && restauranteId && printerName)) return;

  realtimeChannel = supabase
    .channel('impresion-' + restauranteId)
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'Pedidos_dia', filter: `restaurante_id=eq.${restauranteId}` },
      () => procesarPendientes('realtime'))
    .subscribe((status) => { if (status === 'SUBSCRIBED') procesarPendientes('rt-reconnect'); });

  pollTimer = setInterval(() => procesarPendientes('barrido').catch(() => {}), 10000);
  procesarPendientes('arranque');
  sendStatus();
}

function detenerAgente() {
  if (realtimeChannel) { supabase.removeChannel(realtimeChannel); realtimeChannel = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  sendStatus();
}

async function procesarPendientes(origen) {
  if (corriendo || !imprimirAqui || !restauranteId || !printerName) return;
  corriendo = true;
  try {
    const { data, error } = await supabase
      .from('Pedidos_dia').select('*')
      .eq('restaurante_id', restauranteId).eq('impreso', false)
      .order('created_at', { ascending: true }).limit(50);
    if (error) { console.error('[consulta]', error.message); return; }
    if (!data || !data.length) return;
    console.log(`(${origen}) ${data.length} por imprimir`);

    for (const pedido of data) {
      try {
        await enviarAImpresora(construirTicket(pedido));
        const { error: upErr } = await supabase.from('Pedidos_dia').update({ impreso: true }).eq('id', pedido.id);
        if (upErr) console.error('[marcar]', pedido.id, upErr.message);
        else { console.log('Impreso', pedido.id); fallosNotificados.delete(pedido.id); }
      } catch (e) {
        // no se marca impreso -> se reintenta. Contamos el intento y avisamos si insiste.
        const intentos = (pedido.intentos || 0) + 1;
        try { await supabase.from('Pedidos_dia').update({ intentos }).eq('id', pedido.id); } catch {}
        console.error('[imprimir]', pedido.id, 'intento', intentos, '-', e.message);
        if (intentos >= UMBRAL_ALERTA) notificarProblema(pedido);
      }
    }
  } finally {
    corriendo = false;
    pushRecientes();
  }
}

// Avisa (una vez por pedido) con notificacion de Windows cuando un ticket insiste en fallar
function notificarProblema(pedido) {
  if (fallosNotificados.has(pedido.id)) return;
  fallosNotificados.add(pedido.id);
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: 'No se pudo imprimir un pedido',
        body: `Pedido de ${pedido.numero || 's/n'}. Revisa la impresora: encendida, con papel y bien conectada.`,
      }).show();
    }
  } catch {}
}

// Empuja los ultimos pedidos a la UI (para el panel de "Ultimos pedidos")
function pushRecientes() {
  getRecientes().then((r) => { if (win) win.webContents.send('recientes', r); }).catch(() => {});
}

async function getRecientes() {
  if (!restauranteId) return [];
  const { data, error } = await supabase
    .from('Pedidos_dia')
    .select('id, numero, created_at, valor, impreso, intentos')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
    .limit(12);
  if (error) { console.error('[recientes]', error.message); return []; }
  return data || [];
}

// ---------- impresion (nativa) ----------
async function enviarAImpresora(bytes) {
  printRaw(printerName, bytes); // sincrono y rapido; lanza Error si falla
}

async function imprimirPrueba() {
  if (!printerName) throw new Error('Elige una impresora primero');
  await enviarAImpresora(construirTicket({
    created_at: new Date().toISOString(), numero: '—',
    pedido: 'TICKET DE PRUEBA\nSi ves esto, la impresora funciona.',
    valor: '0', Barrio: 'Sin registro', Direccion: 'Sin registro', nota: '',
  }));
}

// ---------- ticket ESC/POS ----------
const ESC = 0x1B, GS = 0x1D;
function construirTicket(p) {
  const partes = [];
  const raw = (a) => partes.push(Buffer.from(a));
  const txt = (s) => partes.push(Buffer.from(limpia(s), 'ascii'));
  const nl = (n = 1) => partes.push(Buffer.from('\n'.repeat(n)));
  const linea = () => '-'.repeat(ANCHO);

  raw([ESC, 0x40]);
  raw([ESC, 0x61, 0x01]); raw([ESC, 0x21, 0x30]);
  txt(restauranteNombre || 'PEDIDO'); nl();
  raw([ESC, 0x21, 0x00]); txt('* PEDIDO *'); nl();
  raw([ESC, 0x61, 0x00]);
  txt(linea()); nl();
  txt('Fecha: ' + fmtFecha(p.created_at)); nl();
  if (p.numero) { txt('Tel:   ' + p.numero); nl(); }
  txt(linea()); nl();
  for (const l of wrap(p.pedido || '', ANCHO)) { txt(l); nl(); }
  txt(linea()); nl();
  if (p.Barrio && p.Barrio !== 'Sin registro') { txt('Barrio: ' + p.Barrio); nl(); }
  if (p.Direccion && p.Direccion !== 'Sin registro') { for (const l of wrap('Direccion: ' + p.Direccion, ANCHO)) { txt(l); nl(); } }

  if (esNotaUtil(p.nota)) {
    raw([ESC, 0x21, 0x08]);
    for (const l of wrap('NOTA: ' + p.nota, ANCHO)) { txt(l); nl(); }
    raw([ESC, 0x21, 0x00]);
    txt(linea()); nl();
  }

  raw([ESC, 0x21, 0x08]); txt('TOTAL: $' + (p.valor || '')); nl(); raw([ESC, 0x21, 0x00]);
  nl(4); raw([GS, 0x56, 0x01]);
  return Buffer.concat(partes);
}
function esNotaUtil(nota) {
  if (!nota) return false;
  const n = String(nota).trim().toLowerCase();
  return n !== '' && n !== 'ninguna' && n !== 'sin nota' && n !== 'n/a';
}
function limpia(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x00-\x7F]/g, ''); }
function wrap(s, w) {
  const ps = String(s).replace(/\r/g, '').split('\n');
  const out = [];
  for (const para of ps) {
    const palabras = para.split(/\s+/);
    let cur = '';
    for (const word of palabras) {
      if ((cur + ' ' + word).trim().length > w) { if (cur) out.push(cur); cur = word; }
      else cur = cur ? cur + ' ' + word : word;
    }
    out.push(cur);
  }
  return out.length ? out : [''];
}
function fmtFecha(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d)) return String(ts).slice(0, 16);
  const partes = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).formatToParts(d);
  const g = (t) => { const x = partes.find((p) => p.type === t); return x ? x.value : ''; };
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')} ${g('dayPeriod')}`;
}

// ---------- auto-actualizaciones ----------
function sendUpdate(u) { updateState = u; if (win) win.webContents.send('update', u); }
function buscarActualizaciones() {
  if (!app.isPackaged) { sendUpdate({ state: 'none' }); return; }
  autoUpdater.checkForUpdates().catch((e) => sendUpdate({ state: 'error', message: String(e && e.message || e) }));
}
function setupUpdater() {
  if (!app.isPackaged) return; // en desarrollo no hay updates
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendUpdate({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => sendUpdate({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => sendUpdate({ state: 'error', message: String(err && err.message || err) }));
  buscarActualizaciones();
  setInterval(buscarActualizaciones, 6 * 60 * 60 * 1000); // cada 6 horas
}

// ---------- estado hacia la UI ----------
async function sendStatus() {
  if (!win) return;
  let email = null;
  try { const { data } = await supabase.auth.getUser(); email = data && data.user ? data.user.email : null; } catch {}
  win.webContents.send('status', {
    loggedIn: !!email, email, restauranteId, restauranteNombre, printerName, imprimirAqui,
    running: !!realtimeChannel, version: app.getVersion(),
  });
}

// ---------- IPC ----------
ipcMain.handle('login', async () => { await loginGoogle(); await sendStatus(); });
ipcMain.handle('logout', async () => { detenerAgente(); imprimirAqui = false; saveConfig(); try { await supabase.auth.signOut(); } catch {} await sendStatus(); });
ipcMain.handle('getRestaurantes', async () => getRestaurantes());
ipcMain.handle('getPrinters', async () => getPrinters());
ipcMain.handle('selectRestaurante', async (_e, r) => { restauranteId = r.id; restauranteNombre = r.nombre; saveConfig(); if (imprimirAqui) iniciarAgente(); await sendStatus(); });
ipcMain.handle('selectPrinter', async (_e, name) => { printerName = name; saveConfig(); if (imprimirAqui) iniciarAgente(); await sendStatus(); });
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
ipcMain.handle('checkUpdate', async () => buscarActualizaciones());
ipcMain.handle('installUpdate', async () => { app.isQuitting = true; autoUpdater.quitAndInstall(); });

// ---------- arranque ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });

  app.whenReady().then(async () => {
    app.setAppUserModelId('cloud.ianativa.impresion'); // para notificaciones de Windows
    loadConfig();
    createWindow();
    createTray();
    app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session && session.access_token) supabase.realtime.setAuth(session.access_token);
      if (session && imprimirAqui && restauranteId && printerName) iniciarAgente();
    } catch (e) { console.error(e); }

    if (!process.argv.includes('--hidden')) win.show();
    sendStatus();
    setupUpdater();
  });

  app.on('window-all-closed', () => { /* sigue viva en la bandeja */ });
}
