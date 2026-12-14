// La ventana principal: impresion (siempre) y el POS para cuando no hay internet.
const $ = (id) => document.getElementById(id);
const P = window.PedidoSinInternet;
const pesos = P.pesos;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hora = (ts) => {
  const d = new Date(ts);
  return isNaN(d) ? '' : new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(/\s+/g, ' ');
};
const haceCuanto = (ts) => {
  const min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (min < 1) return 'hace un momento';
  if (min < 60) return `hace ${min} min`;
  const d = new Date(ts);
  const hoy = new Date().toDateString() === d.toDateString();
  return hoy ? `hoy a las ${hora(ts)}` : `el ${d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })} a las ${hora(ts)}`;
};

let status = {};
let sin = null;          // estado del modo sin internet
let copia = null;        // la copia del menu guardada en este PC
let tab = 'impresion';
let avisoSesion = '';

// ---------------------------------------------------------------- pestañas
function irA(t) {
  tab = t;
  document.querySelectorAll('#tabs .chip').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $('tImpresion').classList.toggle('hide', t !== 'impresion');
  $('tPos').classList.toggle('hide', t !== 'pos');
  $('tCola').classList.toggle('hide', t !== 'cola');
  if (t === 'pos') pintarPos();
}
document.querySelectorAll('#tabs .chip').forEach((b) => b.addEventListener('click', () => irA(b.dataset.tab)));

// ---------------------------------------------------------------- estado general
function pintarStatus(s) {
  status = s || {};
  $('vLogin').classList.toggle('hide', !!s.loggedIn);
  $('vApp').classList.toggle('hide', !s.loggedIn);
  if (s.version) $('ver').textContent = 'Versión ' + s.version;
  $('negocio').classList.toggle('hide', !s.loggedIn || !s.restauranteNombre);
  $('negocioNombre').textContent = s.restauranteNombre || '';
  $('negocioInicial').textContent = (s.restauranteNombre || '·').trim().charAt(0).toUpperCase();
  if (!s.loggedIn) { $('estado').classList.add('hide'); return; }
  $('email').textContent = s.email || '';
  $('tgImprimir').classList.toggle('off', !s.imprimirAqui);
  $('tgImprimir').setAttribute('aria-checked', String(!!s.imprimirAqui));
  $('tgFraccionar').classList.toggle('off', !s.fraccionar);
  $('tgFraccionar').setAttribute('aria-checked', String(!!s.fraccionar));
  if (s.anchoMM) $('selAncho').value = String(s.anchoMM);
  if (s.modo) $('selModo').value = s.modo;
  if (s.printerName && $('selPrinter').value !== s.printerName) cargarImpresoras();
  pintarEstado();
}

function pintarEstado() {
  const e = $('estado');
  if (!status.loggedIn) return;
  e.classList.remove('hide');
  const porEnviar = sin ? sin.porEnviar : 0;
  if (sin && sin.online === false) {
    e.className = 'estado sin';
    e.textContent = porEnviar ? `Sin internet · ${porEnviar} ${porEnviar === 1 ? 'pedido' : 'pedidos'} por enviar` : 'Sin internet';
  } else if (status.imprimirAqui && status.running) {
    e.className = 'estado ok';
    e.textContent = porEnviar ? `Con internet · enviando ${porEnviar}` : 'Con internet · imprimiendo';
  } else {
    e.className = 'estado apagado';
    e.textContent = 'No imprime en este PC';
  }
}

// ---------------------------------------------------------------- impresión
async function cargarNegocios() {
  try {
    const rs = await window.api.getRestaurantes();
    const sel = $('selRest');
    sel.innerHTML = '<option value="">Elige el negocio</option>' + rs.map((r) => `<option value="${r.id}">${esc(r.nombre)}</option>`).join('');
    if (status.restauranteId) sel.value = String(status.restauranteId);
  } catch {
    // Sin internet no hay lista: se deja el negocio que ya estaba elegido.
    if (status.restauranteId) $('selRest').innerHTML = `<option value="${status.restauranteId}">${esc(status.restauranteNombre || 'Negocio')}</option>`;
  }
}
async function cargarImpresoras() {
  const ps = await window.api.getPrinters();
  const sel = $('selPrinter');
  // La impresora guardada se muestra aunque ahora no aparezca (apagada o desconectada).
  const falta = status.printerName && !ps.includes(status.printerName) ? `<option value="${esc(status.printerName)}">${esc(status.printerName)} (no aparece ahora)</option>` : '';
  sel.innerHTML = '<option value="">Elige la impresora</option>' + falta + ps.map((p) => `<option>${esc(p)}</option>`).join('');
  if (status.printerName) sel.value = status.printerName;
}
const msg = (id, texto, tipo) => { const e = $(id); e.textContent = texto || ''; e.className = 'msg ' + (tipo || ''); };
const accion = (id, fn) => $(id).addEventListener('click', async () => {
  try { await fn(); } catch (e) { msg('appMsg', (e && e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'err'); }
});

$('selRest').addEventListener('change', async (ev) => {
  const id = Number(ev.target.value);
  if (!id) return;
  await window.api.selectRestaurante({ id, nombre: ev.target.selectedOptions[0].textContent });
  msg('appMsg', '');
});
$('selPrinter').addEventListener('change', (ev) => window.api.selectPrinter(ev.target.value || null));
$('selAncho').addEventListener('change', (ev) => window.api.selectAncho(ev.target.value));
$('selModo').addEventListener('change', (ev) => window.api.selectModo(ev.target.value));
accion('btnRefreshPrinters', cargarImpresoras);
accion('tgImprimir', async () => {
  if (status.imprimirAqui) { await window.api.desactivar(); msg('appMsg', 'Este PC ya no imprime los pedidos.'); }
  else { await window.api.activar(); msg('appMsg', 'Listo: los pedidos salen en esta impresora.', 'ok'); }
});
accion('tgFraccionar', () => window.api.selectFraccionar(!status.fraccionar));
accion('btnTest', async () => { await window.api.testPrint(); msg('appMsg', 'Se envió el ticket de prueba.', 'ok'); });
accion('btnDisenar', () => window.api.abrirDiseno());
accion('btnPanel', () => window.api.abrirPanel());
accion('btnPanel2', () => window.api.abrirPanel());
accion('btnIrPos', () => irA('pos'));
accion('btnLogout', () => window.api.logout());
accion('btnCheck', () => window.api.checkUpdate());
accion('btnInstall', () => window.api.installUpdate());
$('btnLogin').addEventListener('click', async () => {
  msg('loginMsg', 'Se abrió el navegador para entrar con Google…');
  try { await window.api.login(); msg('loginMsg', ''); await cargarNegocios(); } catch (e) { msg('loginMsg', 'No se pudo entrar. Intenta otra vez.', 'err'); }
});

function pintarRecientes(rows) {
  const cont = $('recientes');
  if (!rows || !rows.length) {
    cont.innerHTML = `<div class="muted">${sin && sin.online === false ? 'Sin internet no se ven los pedidos del panel.' : 'Aquí aparecen los pedidos que salen en esta impresora.'}</div>`;
    return;
  }
  cont.innerHTML = rows.slice(0, 6).map((r) => {
    const fallo = !r.impreso && (r.intentos || 0) >= 3;
    const tag = r.impreso ? '<span class="tag verde">Impreso</span>' : fallo ? '<span class="tag rojo">No salió</span>' : '<span class="tag ambar">Por imprimir</span>';
    return `<div class="rec"><div><b>${esc(r.numero || 's/n')}</b> · ${pesos(r.valor)}<div class="muted">${hora(r.created_at)}</div></div><div>${tag} <button class="btn peq" data-rep="${r.id}">Reimprimir</button></div></div>`;
  }).join('');
}
$('recientes').addEventListener('click', async (ev) => {
  const id = ev.target.dataset && ev.target.dataset.rep;
  if (!id) return;
  try { await window.api.reimprimir(Number(id)); msg('appMsg', 'Se envió a la impresora.', 'ok'); } catch { msg('appMsg', 'No se pudo reimprimir. Revisa la conexión.', 'err'); }
});

function pintarUpdate(u) {
  const bar = $('updateBar'), btn = $('btnInstall');
  let texto = '';
  if (u.state === 'available' || u.state === 'downloading') texto = `Descargando la versión nueva${u.percent != null ? ` (${u.percent} %)` : ''}…`;
  if (u.state === 'ready') texto = `La versión ${u.version || 'nueva'} se instala sola en un momento sin pedidos.`;
  if (u.state === 'instalada') { texto = `Se instaló la versión ${u.version}.`; clearTimeout(pintarUpdate.t); pintarUpdate.t = setTimeout(() => bar.classList.add('hide'), 8000); }
  if (u.state === 'none' && u.manual) texto = 'Tienes la última versión.';
  if (u.state === 'error' && u.manual) texto = 'No se pudo buscar la versión nueva. Intenta más tarde.';
  if (u.state === 'checking' && u.manual) texto = 'Buscando la versión nueva…';
  $('updateText').textContent = texto;
  btn.classList.toggle('hide', u.state !== 'ready');
  bar.classList.toggle('hide', !texto);
}

// ---------------------------------------------------------------- sin internet: avisos y cola
function pintarSinInternet(s) {
  const antes = sin;
  sin = s;
  if (!s) return;
  pintarEstado();
  // Se fue el internet: el POS se abre solo. Volvió: de vuelta a solo imprimir.
  if (antes && antes.online !== false && s.online === false) irA('pos');
  if (antes && antes.online === false && s.online === true && tab === 'pos') irA(s.porEnviar || s.ultimoEnvio ? 'cola' : 'impresion');

  const avisos = [];
  if (s.online === false) {
    avisos.push(`<div class="aviso ambar"><img src="nativo/cara.webp" alt="" /><div><strong>Sin internet desde las ${hora(s.desde)}</strong>Sigue tomando pedidos aquí: se imprimen ya y se envían al panel cuando vuelva la conexión.${s.copia ? ` Menú guardado ${haceCuanto(s.copia.generado)}.` : ''}</div></div>`);
  } else if (s.ultimoEnvio) {
    const u = s.ultimoEnvio;
    const f = u.facturas ? ` y ${u.facturas} ${u.facturas === 1 ? 'factura electrónica' : 'facturas electrónicas'} a la DIAN` : '';
    avisos.push(`<div class="aviso verde"><img src="nativo/trofeo.webp" alt="" /><div><strong>Volvió el internet a las ${hora(u.en)}</strong>Se ${u.enviados === 1 ? 'envió 1 pedido' : `enviaron ${u.enviados} pedidos`} al panel${f}. Desde ahora los pedidos se toman en el panel.</div></div>`);
  }
  const rechazados = s.pedidos.filter((p) => p.estado === 'rechazado').length;
  if (rechazados) avisos.push(`<div class="aviso rojo"><span>!</span><div><strong>${rechazados === 1 ? 'Un pedido no se pudo enviar' : `${rechazados} pedidos no se pudieron enviar`}.</strong>Míralos en Pedidos sin enviar y pásalos al panel a mano.</div></div>`);
  if (avisoSesion) avisos.push(`<div class="aviso rojo"><span>!</span><div><strong>${esc(avisoSesion)}</strong></div></div>`);
  $('avisos').innerHTML = avisos.join('');

  $('copiaInfo').textContent = s.copia
    ? `Copia guardada ${haceCuanto(s.copia.generado)}: ${s.copia.productos} productos, ${s.copia.abiertas} ${s.copia.abiertas === 1 ? 'mesa abierta' : 'mesas abiertas'} y ${s.copia.barrios} barrios.`
    : 'La copia del menú se guarda sola cuando hay internet.';
  $('btnIrPos').disabled = s.online !== false;
  const n = s.porEnviar;
  $('nCola').innerHTML = n ? `<span class="cuenta">${n}</span>` : '';
  pintarCola();
  if (tab === 'pos') pintarPos();
}

function textoEntrega(p) {
  const e = p.entrega || {};
  const base = e.tipo === 'mesa' ? `Mesa ${e.mesa}${p.adicion ? ' · adición' : ''}` : e.tipo === 'domicilio' ? 'Domicilio' : 'Recoge';
  return p.cliente ? `${base} · ${p.cliente}` : base;
}
function pintarCola() {
  const ps = (sin ? sin.pedidos : []).slice().reverse();
  $('colaVacia').classList.toggle('hide', ps.length > 0);
  $('colaCard').classList.toggle('hide', !ps.length);
  $('colaFilas').innerHTML = ps.map((p) => {
    const r = p.resultado || {};
    let estado = '<span class="tag ambar">Por enviar</span>';
    if (p.estado === 'enviado') estado = '<span class="tag verde">Enviado</span>';
    if (p.estado === 'rechazado') estado = `<span class="tag rojo">No se pudo enviar</span><div class="muted">${esc(p.error)}</div>`;
    let factura = '<span class="muted">No</span>';
    if (p.factura) {
      factura = esc(p.factura.nombre);
      if (r.factura === 'emitida') factura += '<div><span class="tag verde">Enviada a la DIAN</span></div>';
      if (r.factura === 'pendiente') factura += `<div class="muted">Pendiente: ${esc(r.factura_error || 'emítela desde el pedido')}</div>`;
    }
    const acciones = p.estado === 'rechazado'
      ? `<button class="btn peq" data-reintentar="${p.id_local}">Reintentar</button> <button class="btn peq" data-quitar="${p.id_local}">Ya lo pasé al panel</button>`
      : `<button class="btn peq" data-reimprimir="${p.id_local}">Reimprimir</button>`;
    return `<tr><td><b>${esc(p.numero)}</b></td><td>${r.numero_panel ? `<b>#${r.numero_panel}</b>` : r.pedido_id ? '<span class="muted">En el panel</span>' : '<span class="muted">—</span>'}</td>
      <td>${hora(p.tomado_en)}</td><td>${esc(textoEntrega(p))}</td><td>${pesos(r.total || p.total_local)}${r.total && r.total !== p.total_local ? `<div class="muted">En el papel ${pesos(p.total_local)}</div>` : ''}</td>
      <td>${factura}</td><td>${estado}${p.impreso === false ? '<div class="muted">No salió impreso</div>' : ''}</td><td>${acciones}</td></tr>`;
  }).join('');
}
$('colaFilas').addEventListener('click', async (ev) => {
  const d = ev.target.dataset || {};
  try {
    if (d.reimprimir) await window.api.reimprimirSinInternet(d.reimprimir);
    if (d.reintentar) await window.api.reintentarSinInternet(d.reintentar);
    if (d.quitar) await window.api.quitarSinInternet(d.quitar);
  } catch (e) { /* el aviso llega con el estado */ }
});

// ---------------------------------------------------------------- POS sin internet
let carrito = [];
let entrega = 'recoger';
let categoria = null;
let conFactura = false;

async function pintarPos() {
  const online = !sin || sin.online !== false;
  if (!online && !copia) copia = await window.api.copiaSinInternet();
  if (!online && copia && sin && sin.copia && copia.generado !== sin.copia.generado) copia = await window.api.copiaSinInternet();
  $('posConInternet').classList.toggle('hide', !online);
  $('posSinCopia').classList.toggle('hide', online || !!copia);
  $('posListo').classList.toggle('hide', online || !copia);
  if (online || !copia) return;
  pintarProductos();
  pintarCarrito();
  $('listaMesas').innerHTML = (copia.mesas || []).map((m) => `<option value="${esc(m)}">`).join('');
  $('listaBarrios').innerHTML = (copia.barrios || []).map((b) => `<option value="${esc(b.nombre)}">`).join('');
  $('bloqueFactura').classList.toggle('hide', !copia.facturacion);
}

function pintarProductos() {
  const q = $('buscar').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const cats = [...new Set((copia.productos || []).map((p) => p.categoria))];
  $('categorias').innerHTML = [`<button class="chip ${!categoria ? 'on' : ''}" data-cat="">Todo</button>`, ...cats.map((c) => `<button class="chip ${categoria === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`)].join('');
  const lista = (copia.productos || []).filter((p) => (!categoria || p.categoria === categoria) && (!q || p.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)));
  let html = '', actual = null;
  for (const p of lista) {
    if (p.categoria !== actual) { actual = p.categoria; html += `<div class="cat">${esc(actual)}</div>`; }
    html += `<button class="prod" data-prod="${p.id}" ${p.disponible ? '' : 'disabled'}><span>${esc(p.nombre)}${p.disponible ? '' : ' <span class="tag gris">Agotado</span>'}</span><span class="der"><span class="precio">${pesos(p.precio)}</span><span class="mas">+</span></span></button>`;
  }
  $('productos').innerHTML = html || '<p class="muted">No hay productos con ese nombre.</p>';
}
$('buscar').addEventListener('input', pintarProductos);
$('categorias').addEventListener('click', (ev) => { if (ev.target.dataset.cat === undefined) return; categoria = ev.target.dataset.cat || null; pintarProductos(); });
$('productos').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-prod]');
  if (!b) return;
  const id = Number(b.dataset.prod);
  if (P.gruposDe(copia, id).length) abrirOpciones(id);
  else agregar({ producto_id: id, cantidad: 1, opciones: [], nota: '' });
});

function firma(l) { return `${l.producto_id}|${l.opciones.map((o) => `${o.id}x${o.unidades || 1}`).sort().join(',')}|${(l.nota || '').trim().toLowerCase()}`; }
function agregar(l) {
  const igual = carrito.find((x) => firma(x) === firma(l));
  if (igual) igual.cantidad += l.cantidad; else carrito.push(l);
  pintarCarrito();
}

function entregaActual() {
  if (entrega === 'mesa') return { tipo: 'mesa', mesa: $('mesa').value.trim() };
  if (entrega === 'domicilio') {
    const nombre = $('barrio').value.trim();
    const b = (copia.barrios || []).find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
    return b ? { tipo: 'domicilio', barrio_id: b.id, direccion: $('direccion').value.trim() }
      : { tipo: 'domicilio', barrio_manual: nombre, domicilio_manual: Number($('costoManual').value.replace(/\D/g, '')) || 0, direccion: $('direccion').value.trim() };
  }
  return { tipo: 'recoger' };
}

function pintarCarrito() {
  const nombre = (id) => ((copia.productos || []).find((p) => p.id === id) || {}).nombre || '';
  const op = (id) => ((copia.opciones || []).find((o) => o.id === id) || {}).nombre || '';
  $('lineas').innerHTML = carrito.length
    ? carrito.map((l, i) => `<div class="linea"><div>${esc(nombre(l.producto_id))}${l.opciones.length ? `<div class="muted">${l.opciones.map((o) => esc(op(o.id)) + ((o.unidades || 1) > 1 ? ' x' + o.unidades : '')).join(', ')}</div>` : ''}${l.nota ? `<div class="muted">✏️ ${esc(l.nota)}</div>` : ''}</div>
      <div class="ctl"><button class="mini" data-menos="${i}" aria-label="Quitar uno">−</button><b>${l.cantidad}</b><button class="mini" data-mas="${i}" aria-label="Agregar uno">+</button><span style="min-width:72px;text-align:right">${pesos(P.precioUnidad(copia, l) * l.cantidad)}</span></div></div>`).join('')
    : '<div class="muted" style="padding:14px 0;text-align:center">Toca un producto para agregarlo.</div>';
  const ent = entregaActual();
  const t = P.totales(copia, carrito, ent);
  $('total').textContent = pesos(t.total);
  $('domicilioTxt').classList.toggle('hide', !t.domicilio);
  $('domicilioTxt').textContent = t.domicilio ? `Incluye ${pesos(t.domicilio)} del domicilio.` : '';
  document.querySelectorAll('#entrega button').forEach((b) => b.classList.toggle('on', b.dataset.e === entrega));
  $('campoMesa').classList.toggle('hide', entrega !== 'mesa');
  $('campoDomicilio').classList.toggle('hide', entrega !== 'domicilio');
  $('costoManual').classList.toggle('hide', !(entrega === 'domicilio' && $('barrio').value.trim() && !ent.barrio_id));
  const abierta = entrega === 'mesa' && ent.mesa ? (copia.abiertas || []).find((a) => a.mesa === ent.mesa) : null;
  $('mesaInfo').textContent = abierta ? `La mesa ${ent.mesa} tiene la cuenta abierta (${pesos(abierta.total)}): esto se le suma.` : '';
  $('tgFactura').classList.toggle('off', !conFactura);
  $('factura').classList.toggle('hide', !conFactura);
  $('fDv').classList.toggle('hide', $('fTipo').value !== '31');
  const listo = carrito.length > 0;
  $('btnCrear').disabled = !listo;
  $('btnCrear').textContent = listo ? `Crear pedido e imprimir · ${pesos(t.total)}` : 'Toca productos para armar el pedido';
}
$('lineas').addEventListener('click', (ev) => {
  const d = ev.target.dataset || {};
  if (d.mas) carrito[Number(d.mas)].cantidad++;
  if (d.menos) { const l = carrito[Number(d.menos)]; l.cantidad--; if (l.cantidad <= 0) carrito.splice(Number(d.menos), 1); }
  pintarCarrito();
});
$('entrega').addEventListener('click', (ev) => { if (!ev.target.dataset.e) return; entrega = ev.target.dataset.e; pintarCarrito(); });
['mesa', 'barrio', 'costoManual', 'fTipo'].forEach((id) => $(id).addEventListener('input', pintarCarrito));
$('tgFactura').addEventListener('click', () => { conFactura = !conFactura; pintarCarrito(); });
$('fNumero').addEventListener('input', () => {
  const n = $('fNumero').value.replace(/[^0-9A-Za-z]/g, '');
  const c = (copia.clientes_factura || []).find((x) => x.identificacion === n && x.tipo_documento === $('fTipo').value);
  if (c) {
    $('fNombre').value = c.nombre || '';
    $('fCorreo').value = c.correo || '';
    if (c.dv) $('fDv').value = c.dv;
    $('fInfo').textContent = 'Datos de la última factura a este cliente.';
  } else $('fInfo').textContent = 'Si ya le facturaste antes, se llena solo con el documento.';
});

function limpiarPedido() {
  carrito = []; conFactura = false;
  ['mesa', 'barrio', 'costoManual', 'direccion', 'cliente', 'telefono', 'nota', 'fNumero', 'fDv', 'fNombre', 'fCorreo'].forEach((id) => { $(id).value = ''; });
  pintarCarrito();
}

$('btnCrear').addEventListener('click', async () => {
  const boton = $('btnCrear');
  boton.disabled = true;
  msg('posMsg', '');
  try {
    let factura = null;
    if (conFactura) {
      const tipo = $('fTipo').value;
      factura = {
        tipo_documento: tipo,
        identificacion: $('fNumero').value.replace(tipo === '41' ? /[^0-9A-Za-z]/g : /\D/g, ''),
        dv: tipo === '31' ? $('fDv').value.replace(/\D/g, '') || null : null,
        organizacion: tipo === '31' ? '1' : '2',
        nombre: $('fNombre').value.trim(),
        correo: $('fCorreo').value.trim() || null,
      };
      if (factura.identificacion.length < 5) throw new Error('El número de documento está incompleto.');
      if (factura.nombre.length < 3) throw new Error('Escribe el nombre o la razón social.');
    }
    const r = await window.api.crearSinInternet({
      carrito, entrega: entregaActual(),
      cliente: $('cliente').value, telefono: $('telefono').value, nota: $('nota').value, factura,
    });
    limpiarPedido();
    msg('posMsg', r.impreso ? `Pedido ${r.numero} guardado e impreso.` : `Pedido ${r.numero} guardado, pero no salió impreso. ${String(r.errorImpresion || "").replace(/\.*$/, "")}. Reimprímelo desde Pedidos sin enviar.`, r.impreso ? 'ok' : 'err');
  } catch (e) {
    msg('posMsg', (e && e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'err');
  } finally {
    pintarCarrito();
  }
});

// ---------------------------------------------------------------- opciones de un producto
let abierto = null; // { producto_id, elegidas: Map(id -> unidades), cantidad }
function abrirOpciones(id) {
  const p = copia.productos.find((x) => x.id === id);
  abierto = { producto_id: id, elegidas: new Map(), cantidad: 1 };
  for (const g of P.gruposDe(copia, id)) for (const o of g.opciones) if (o.predeterminada) abierto.elegidas.set(o.id, 1);
  $('opTitulo').textContent = `${p.nombre} · ${pesos(p.precio)}`;
  $('opNota').value = '';
  msg('opMsg', '');
  pintarOpciones();
  $('capaOpciones').classList.remove('hide');
  $('opAgregar').focus();
}
function cerrarOpciones() { $('capaOpciones').classList.add('hide'); abierto = null; }
function pintarOpciones() {
  $('opGrupos').innerHTML = P.gruposDe(copia, abierto.producto_id).map((g) => {
    const regla = g.min > 0 ? (g.max === 1 ? 'Elige 1' : `Elige de ${g.min} a ${g.max || 'varias'}`) : g.max ? `Hasta ${g.max}` : 'Opcional';
    return `<div class="grupo"><div class="grupo-t"><span>${esc(g.nombre)}</span><span class="muted">${regla}${g.gratis ? ` · ${g.gratis} sin costo` : ''}</span></div>${g.opciones.map((o) => {
      const n = abierto.elegidas.get(o.id) || 0;
      return `<button class="op ${n ? 'on' : ''}" data-op="${o.id}" data-grupo="${g.id}"><span>${esc(o.nombre)}${n > 1 ? ` x${n}` : ''}</span><span class="muted">${o.precio ? '+' + pesos(o.precio) : ''}</span></button>`;
    }).join('')}</div>`;
  }).join('');
  $('opCant').textContent = abierto.cantidad;
  const unidad = P.precioUnidad(copia, { producto_id: abierto.producto_id, opciones: [...abierto.elegidas].map(([id, u]) => ({ id, unidades: u })) });
  $('opAgregar').textContent = `Agregar · ${pesos(unidad * abierto.cantidad)}`;
}
$('opGrupos').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-op]');
  if (!b) return;
  const id = Number(b.dataset.op), g = copia.grupos.find((x) => x.id === Number(b.dataset.grupo));
  const delGrupo = copia.opciones.filter((o) => o.grupo_id === g.id).map((o) => o.id);
  if (g.max === 1) { delGrupo.forEach((x) => abierto.elegidas.delete(x)); abierto.elegidas.set(id, 1); }
  else if (abierto.elegidas.has(id)) abierto.elegidas.delete(id);
  else {
    const usados = delGrupo.reduce((s, x) => s + (abierto.elegidas.get(x) || 0), 0);
    if (g.max && usados >= g.max) { msg('opMsg', `En ${g.nombre} van máximo ${g.max}.`, 'err'); return; }
    abierto.elegidas.set(id, 1);
  }
  msg('opMsg', '');
  pintarOpciones();
});
$('opMas').addEventListener('click', () => { abierto.cantidad++; pintarOpciones(); });
$('opMenos').addEventListener('click', () => { abierto.cantidad = Math.max(1, abierto.cantidad - 1); pintarOpciones(); });
$('opCerrar').addEventListener('click', cerrarOpciones);
$('capaOpciones').addEventListener('click', (ev) => { if (ev.target === $('capaOpciones')) cerrarOpciones(); });
$('opAgregar').addEventListener('click', () => {
  const opciones = [...abierto.elegidas].map(([id, unidades]) => ({ id, unidades }));
  const prob = P.problemaOpciones(copia, abierto.producto_id, opciones);
  if (prob) { msg('opMsg', prob, 'err'); return; }
  agregar({ producto_id: abierto.producto_id, cantidad: abierto.cantidad, opciones, nota: $('opNota').value.trim() });
  cerrarOpciones();
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && abierto) cerrarOpciones(); });

// ---------------------------------------------------------------- arranque
// Nativo se mueve solo si la persona no pidió menos movimiento en Windows.
if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) document.querySelectorAll('video').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); });

window.api.onStatus((s) => { const antes = status.restauranteId; pintarStatus(s); if (s.loggedIn && s.restauranteId !== antes) { copia = null; cargarNegocios(); } });
window.api.onUpdate(pintarUpdate);
window.api.onRecientes(pintarRecientes);
window.api.onSinInternet((s) => { copia = s && s.copia && copia && copia.generado === s.copia.generado ? copia : null; pintarSinInternet(s); });
window.api.onAviso((m) => { avisoSesion = m; pintarSinInternet(sin); });

(async () => {
  irA('impresion');
  await window.api.getStatus();
  await cargarImpresoras();
  await cargarNegocios();
  pintarRecientes(await window.api.getRecientes().catch(() => []));
  pintarSinInternet(await window.api.sinInternet());
  if (sin && sin.online === false) irA('pos');
  setInterval(async () => pintarRecientes(await window.api.getRecientes().catch(() => [])), 30000);
})();
