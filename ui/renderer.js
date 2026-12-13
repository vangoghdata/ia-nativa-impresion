const $ = (id) => document.getElementById(id);
let estado = {};
let recientesTimer = null;

function mostrar(msg, tipo, el = 'appMsg') {
  const e = $(el); e.textContent = msg || ''; e.className = 'msg ' + (tipo || '');
}

function pintar(s) {
  estado = s || {};
  $('loginView').classList.toggle('hide', !!s.loggedIn);
  $('appView').classList.toggle('hide', !s.loggedIn);
  if (s.version) $('ver').textContent = 'Version ' + s.version;
  if (!s.loggedIn) { pararRecientes(); return; }

  $('email').textContent = s.email || '—';
  const activo = !!s.running && !!s.imprimirAqui;
  const pill = $('estadoPill');
  pill.className = 'pill ' + (activo ? 'on' : 'off');
  pill.innerHTML = `<span class="dot ${activo ? 'on' : 'off'}"></span> ${activo ? 'Imprimiendo' : 'Inactivo'}`;
  $('btnActivar').classList.toggle('hide', !!s.imprimirAqui);
  $('btnDesactivar').classList.toggle('hide', !s.imprimirAqui);
  if (s.anchoMM) $('selAncho').value = String(s.anchoMM);
  if (s.modo) $('selModo').value = s.modo;
  $('chkFraccionar').checked = !!s.fraccionar;
  // El logo ahora se muestra u oculta en el diseno de cada papel.
  $('logoEstado').textContent = s.logoActivo && s.logoUrl && !s.logoListo ? 'El logo se esta preparando.' : '';
}

function pintarUpdate(u) {
  const bar = $('updateBar'), text = $('updateText'), btn = $('btnInstall');
  bar.classList.remove('ready'); btn.classList.add('hide');
  clearTimeout(window.__updHide);
  let show = true;
  switch (u.state) {
    case 'checking': if (!u.manual) { show = false; break; } text.textContent = 'Buscando actualizaciones...'; break;
    case 'available': text.textContent = `Descargando nueva version ${u.version || ''}...`; break;
    case 'downloading': text.textContent = `Descargando actualizacion... ${u.percent ?? 0}%`; break;
    case 'ready': bar.classList.add('ready'); text.textContent = `Actualizacion ${u.version || ''} lista.`; btn.classList.remove('hide'); break;
    case 'none':
      if (!u.manual) { show = false; break; }
      bar.classList.add('ready'); text.textContent = 'Estas en la ultima version.';
      window.__updHide = setTimeout(() => bar.classList.add('hide'), 4000); break;
    case 'error': if (!u.manual) { show = false; break; } text.textContent = 'No se pudo buscar actualizaciones: ' + (u.message || ''); break;
    default: show = false;
  }
  bar.classList.toggle('hide', !show);
}

function fmtHora(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: true }).format(d);
}

function pintarRecientes(rows) {
  const cont = $('recientes');
  if (!rows || !rows.length) {
    cont.innerHTML = '<div class="rec"><div class="info l2">Sin pedidos todavia</div></div>';
    $('alertBar').classList.add('hide');
    return;
  }
  let problemas = 0;
  cont.innerHTML = rows.map((r) => {
    const fallo = !r.impreso && (r.intentos || 0) >= 3;
    const pend = !r.impreso && !fallo;
    if (fallo) problemas++;
    const st = r.impreso ? '<span style="color:#22c55e">&#10003;</span>'
      : fallo ? '<span style="color:#ef4444">&#10007;</span>'
      : '<span style="color:#f59e0b">&#8987;</span>';
    const estadoTxt = r.impreso ? 'Impreso' : fallo ? 'Fallo al imprimir' : 'Pendiente';
    const total = r.valor ? ('$' + r.valor) : '';
    return `<div class="rec">
      <div class="st">${st}</div>
      <div class="info">
        <div class="l1">${(r.numero || 's/n')} &middot; ${total}</div>
        <div class="l2">${fmtHora(r.created_at)} &middot; ${estadoTxt}</div>
      </div>
      <button class="rep" data-id="${r.id}">Reimprimir</button>
    </div>`;
  }).join('');

  cont.querySelectorAll('.rep').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true; b.textContent = '...';
      try { await window.api.reimprimir(Number(b.dataset.id)); }
      catch (e) { mostrar('No se pudo reimprimir: ' + e.message, 'err'); }
      b.textContent = 'Reimprimir'; b.disabled = false;
    };
  });

  const bar = $('alertBar');
  if (problemas > 0) {
    $('alertText').textContent = `${problemas} pedido(s) no se imprimieron. Revisa la impresora (encendida, con papel y conectada).`;
    bar.classList.remove('hide');
  } else { bar.classList.add('hide'); }
}

function arrancarRecientes() {
  if (recientesTimer) return;
  const tick = async () => { try { pintarRecientes(await window.api.getRecientes()); } catch {} };
  tick();
  recientesTimer = setInterval(tick, 5000);
}
function pararRecientes() { if (recientesTimer) { clearInterval(recientesTimer); recientesTimer = null; } }

async function cargarRestaurantes() {
  const sel = $('selRest');
  try {
    const rests = await window.api.getRestaurantes();
    if (!rests.length) { sel.innerHTML = '<option value="">No tienes restaurantes</option>'; return; }
    sel.innerHTML = '<option value="">Elige uno...</option>' +
      rests.map((r) => `<option value="${r.id}" ${String(r.id) === String(estado.restauranteId) ? 'selected' : ''}>${r.nombre}</option>`).join('');
    sel.onchange = async () => {
      if (!sel.value) return;
      const nombre = sel.options[sel.selectedIndex].textContent;
      await window.api.selectRestaurante({ id: Number(sel.value), nombre });
      mostrar('Restaurante seleccionado', 'ok');
    };
  } catch (e) { sel.innerHTML = '<option value="">Error cargando</option>'; mostrar(e.message, 'err'); }
}

async function cargarImpresoras() {
  const sel = $('selPrinter');
  sel.innerHTML = '<option>Cargando...</option>';
  try {
    const printers = await window.api.getPrinters();
    if (!printers.length) { sel.innerHTML = '<option value="">No se encontraron impresoras</option>'; return; }
    sel.innerHTML = '<option value="">Elige una...</option>' +
      printers.map((n) => `<option value="${n}" ${n === estado.printerName ? 'selected' : ''}>${n}</option>`).join('');
    sel.onchange = async () => {
      if (!sel.value) return;
      await window.api.selectPrinter(sel.value);
      mostrar('Impresora seleccionada', 'ok');
    };
  } catch (e) { sel.innerHTML = '<option value="">Error</option>'; mostrar(e.message, 'err'); }
}

$('btnLogin').onclick = async () => {
  mostrar('Abriendo Google en el navegador...', '', 'loginMsg');
  try { await window.api.login(); mostrar('', '', 'loginMsg'); }
  catch (e) { mostrar('No se pudo iniciar sesion: ' + e.message, 'err', 'loginMsg'); }
};
$('btnLogout').onclick = () => window.api.logout();
$('btnRefreshPrinters').onclick = cargarImpresoras;
$('btnActivar').onclick = async () => {
  mostrar('Activando...', '');
  try { await window.api.activar(); mostrar('Listo. Esta PC ya imprime los pedidos.', 'ok'); }
  catch (e) { mostrar(e.message, 'err'); }
};
$('btnDesactivar').onclick = async () => {
  try { await window.api.desactivar(); mostrar('Impresion desactivada en esta PC.', ''); }
  catch (e) { mostrar(e.message, 'err'); }
};
$('btnTest').onclick = async () => {
  mostrar('Enviando ticket de prueba...', '');
  try { await window.api.testPrint(); mostrar('Ticket enviado. Revisa la impresora.', 'ok'); }
  catch (e) { mostrar(e.message, 'err'); }
};
$('btnCheck').onclick = () => window.api.checkUpdate();
$('btnInstall').onclick = () => window.api.installUpdate();
$('selAncho').onchange = (e) => window.api.selectAncho(e.target.value);
$('selModo').onchange = (e) => window.api.selectModo(e.target.value);
$('chkFraccionar').onchange = (e) => window.api.selectFraccionar(e.target.checked);
$('btnDisenar').onclick = () => window.api.abrirDiseno();

window.api.onStatus(async (s) => {
  const eraLogueado = estado.loggedIn;
  pintar(s);
  if (s.loggedIn && !eraLogueado) { await cargarRestaurantes(); await cargarImpresoras(); arrancarRecientes(); }
});
window.api.onUpdate(pintarUpdate);
window.api.onRecientes(pintarRecientes);
window.api.getStatus();
