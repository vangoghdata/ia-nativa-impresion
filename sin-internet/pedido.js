// =====================================================================
//  Pedidos sin internet: lo que no depende de la ventana ni del disco.
//  Con la copia que bajo del panel (menu, opciones, mesas, domicilios)
//  arma el pedido como lo recibe el panel, estima el total y escribe la
//  comanda igual que la base (armar_resumen_pedido): producto, opciones,
//  nota y un bloque por estacion.
//
//  El total que sale aqui es el del papel. Al volver el internet el panel
//  vuelve a cotizar con sus reglas y ese es el que queda.
// =====================================================================

// Todo dentro de una funcion: en la ventana se carga como script y sus nombres no chocan con los de app.js.
(function () {

/** Los grupos de opciones de un producto, en el orden del panel, con sus opciones disponibles. */
function gruposDe(copia, productoId) {
  const ids = new Set((copia.vinculos || []).filter((v) => v.producto_id === productoId).map((v) => v.grupo_id));
  return (copia.grupos || [])
    .filter((g) => ids.has(g.id))
    .sort((a, b) => (a.orden || 0) - (b.orden || 0) || a.id - b.id)
    .map((g) => ({ ...g, opciones: (copia.opciones || []).filter((o) => o.grupo_id === g.id && o.disponible !== false) }))
    .filter((g) => g.opciones.length);
}

/**
 * Revisa lo elegido contra el minimo y el maximo de cada grupo.
 * elegidas: [{ id, unidades }]. Devuelve el primer problema en palabras, o null.
 */
function problemaOpciones(copia, productoId, elegidas) {
  const porGrupo = new Map();
  for (const e of elegidas || []) {
    const o = (copia.opciones || []).find((x) => x.id === e.id);
    if (!o) continue;
    porGrupo.set(o.grupo_id, (porGrupo.get(o.grupo_id) || 0) + (e.unidades || 1));
  }
  for (const g of gruposDe(copia, productoId)) {
    const n = porGrupo.get(g.id) || 0;
    if (g.min > 0 && n < g.min) return g.min === 1 ? `Elige ${g.nombre.toLowerCase()}.` : `En ${g.nombre} elige al menos ${g.min}.`;
    if (g.max > 0 && n > g.max) return `En ${g.nombre} van máximo ${g.max}.`;
  }
  return null;
}

/** Precio de una unidad del producto con sus opciones (las incluidas gratis del grupo, las mas baratas). */
function precioUnidad(copia, linea) {
  const p = (copia.productos || []).find((x) => x.id === linea.producto_id);
  let total = p ? Number(p.precio) || 0 : 0;
  const porGrupo = new Map();
  for (const e of linea.opciones || []) {
    const o = (copia.opciones || []).find((x) => x.id === e.id);
    if (!o) continue;
    for (let u = 0; u < (e.unidades || 1); u++) {
      if (!porGrupo.has(o.grupo_id)) porGrupo.set(o.grupo_id, []);
      porGrupo.get(o.grupo_id).push(Number(o.precio) || 0);
    }
  }
  for (const [grupoId, precios] of porGrupo) {
    const g = (copia.grupos || []).find((x) => x.id === grupoId);
    const gratis = g ? Number(g.gratis) || 0 : 0;
    precios.sort((a, b) => a - b).forEach((v, i) => { if (i >= gratis) total += v; });
  }
  return total;
}

/** Lo que cuesta el domicilio elegido (barrio de la lista o a mano). */
function costoEntrega(copia, entrega) {
  if (!entrega || entrega.tipo !== 'domicilio') return 0;
  if (entrega.barrio_id) {
    const b = (copia.barrios || []).find((x) => x.id === entrega.barrio_id);
    return b ? Number(b.costo) || 0 : 0;
  }
  return Number(entrega.domicilio_manual) || 0;
}

/** Subtotal, domicilio y total del carrito. */
function totales(copia, carrito, entrega) {
  const subtotal = (carrito || []).reduce((s, l) => s + precioUnidad(copia, l) * (l.cantidad || 1), 0);
  const domicilio = costoEntrega(copia, entrega);
  return { subtotal, domicilio, total: subtotal + domicilio };
}

const nombreProducto = (copia, id) => ((copia.productos || []).find((p) => p.id === id) || {}).nombre || '';
const nombreOpcion = (copia, id) => ((copia.opciones || []).find((o) => o.id === id) || {}).nombre || '';

/** El pedido como lo recibe el panel (el mismo formato que manda el POS). */
function payload(copia, carrito, entrega, nota) {
  const ent = { tipo: entrega.tipo };
  if (entrega.tipo === 'mesa') ent.mesa = String(entrega.mesa || '').trim();
  if (entrega.tipo === 'domicilio') {
    if (entrega.barrio_id) ent.barrio_id = entrega.barrio_id;
    else {
      ent.barrio_manual = String(entrega.barrio_manual || '').trim();
      ent.domicilio_manual = Number(entrega.domicilio_manual) || 0;
    }
    if (entrega.direccion) ent.direccion = String(entrega.direccion).trim();
  }
  return {
    entrega: ent,
    items: (carrito || []).map((l) => ({
      producto_id: l.producto_id,
      nombre: nombreProducto(copia, l.producto_id),
      cantidad: l.cantidad || 1,
      ...(l.nota && l.nota.trim() ? { nota: l.nota.trim() } : {}),
      modificadores: (l.opciones || []).map((o) => ({ modificador_id: o.id, nombre: nombreOpcion(copia, o.id), unidades_por_producto: o.unidades || 1 })),
    })),
    cupones: [],
    ...(nota && nota.trim() ? { nota_general: nota.trim() } : {}),
  };
}

/** "07:45 pm", como lo escribe la base. */
function horaComanda(fecha) {
  const d = new Date(fecha || Date.now());
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(d);
  const v = (t) => (partes.find((p) => p.type === t) || {}).value || '';
  return `${v('hour')}:${v('minute')} ${v('dayPeriod').toLowerCase()}`;
}

/** El encabezado de la comanda: "Mesa 5", "Para recoger" o "Domicilio · Barrio", con el cliente. */
function encabezado(copia, entrega, cliente) {
  let base = 'Para recoger';
  if (entrega.tipo === 'mesa') base = `Mesa ${String(entrega.mesa || '').trim()}`;
  if (entrega.tipo === 'domicilio') {
    const b = entrega.barrio_id ? ((copia.barrios || []).find((x) => x.id === entrega.barrio_id) || {}).nombre : entrega.barrio_manual;
    base = `Domicilio · ${b || 'sin barrio'}`;
  }
  return cliente && cliente.trim() ? `${base} · ${cliente.trim()}` : base;
}

/**
 * El texto de la comanda, igual que armar_resumen_pedido: "-Producto: 2", "   • Opción x2", "   ✏️ nota".
 * Con productos de dos o mas estaciones, un bloque por estacion separado con la tijera.
 */
function comanda(copia, carrito, titulo, fecha) {
  const bloques = new Map();
  (carrito || []).forEach((l) => {
    const p = (copia.productos || []).find((x) => x.id === l.producto_id) || {};
    const est = p.estacion || null;
    const clave = est ? `${est.orden}|${est.nombre}` : '999999|';
    if (!bloques.has(clave)) bloques.set(clave, { est, lineas: [] });
    const b = bloques.get(clave).lineas;
    b.push(`-${p.nombre || ''}: ${l.cantidad || 1}`);
    const ops = (l.opciones || [])
      .map((o) => ({ o, def: (copia.opciones || []).find((x) => x.id === o.id) || {} }))
      .map(({ o, def }) => ({ o, def, g: (copia.grupos || []).find((g) => g.id === def.grupo_id) || {} }))
      .sort((a, b2) => (a.g.orden ?? 999999) - (b2.g.orden ?? 999999) || (a.def.grupo_id || 0) - (b2.def.grupo_id || 0) || (a.def.precio || 0) - (b2.def.precio || 0) || String(a.def.nombre).localeCompare(String(b2.def.nombre)));
    for (const { o, def } of ops) b.push(`   • ${def.nombre || ''}${(o.unidades || 1) > 1 ? ' x' + o.unidades : ''}`);
    if (l.nota && l.nota.trim()) b.push(`   ✏️ ${l.nota.trim()}`);
  });
  const lista = [...bloques.entries()].sort((a, b) => {
    const [oa, na] = a[0].split('|'); const [ob, nb] = b[0].split('|');
    return Number(oa) - Number(ob) || na.localeCompare(nb);
  });
  if (lista.length <= 1) return lista.length ? lista[0][1].lineas.join('\n') : '';
  const raya = '================================';
  return lista
    .map(([, { est, lineas }]) => [raya, `${(est ? est.nombre : 'OTROS').toUpperCase()}${titulo ? '  ·  ' + titulo : ''}`, horaComanda(fecha), raya, ...lineas].join('\n'))
    .join('\n\n- - - - - -  ✂  - - - - - -\n\n');
}

/**
 * Lo que se imprime: un pedido con la forma de una fila de Pedidos_dia, para que salga con el mismo diseno
 * de siempre. El numero es el del pedido sin internet ("S-3").
 */
function paraImprimir(copia, p) {
  const ent = p.entrega;
  const barrio = ent.tipo === 'mesa' ? 'Restaurante' : ent.tipo === 'recoger' ? 'Recoger'
    : ent.barrio_id ? ((copia.barrios || []).find((x) => x.id === ent.barrio_id) || {}).nombre : ent.barrio_manual;
  const direccion = ent.tipo === 'mesa' ? `Mesa ${ent.mesa}` : ent.tipo === 'recoger' ? 'Recoge en local' : ent.direccion || '';
  const notas = [];
  if (p.nota && p.nota.trim()) notas.push(p.nota.trim());
  if (p.adicion) notas.push('Adición a la mesa');
  if (p.factura) notas.push(`Factura electrónica a nombre de ${p.factura.nombre}: llega a su correo cuando vuelva el internet.`);
  notas.push('Tomado sin internet');
  return {
    id: p.id_local,
    created_at: p.tomado_en,
    numero: p.telefono || 'Mostrador',
    cliente: p.cliente || null,
    tipo_entrega: ent.tipo,
    mesa: ent.tipo === 'mesa' ? ent.mesa : null,
    Barrio: barrio || '',
    Direccion: direccion,
    nota: notas.join(' · '),
    valor: p.total_local,
    pedido: comanda(copia, p.carrito, encabezado(copia, ent, p.cliente), p.tomado_en),
    _numeroDia: p.numero,
    _adicion: !!p.adicion,
  };
}

const pesos = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');

// ---------------------------------------------------------------- la cuenta de la mesa
// Igual que la base (armar_cuenta, armar_cuenta_mesa y alistar_pedido): un renglon por producto con su valor a la
// derecha en 32 columnas, las opciones debajo, y al final Consumo, Servicio y como pago.
const miles = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const renglon = (texto, monto) => String(texto).slice(0, 21).padEnd(21) + ('$' + miles(monto)).padStart(11);
const conUnidades = (nombre, u) => `  + ${nombre}${(u || 1) > 1 ? ' x' + u : ''}`;

/** El servicio sobre el consumo, redondeado a la centena como en el panel. */
function servicioDe(consumo, pct) {
  return Math.round(((Number(consumo) || 0) * (Number(pct) || 0)) / 100 / 100) * 100;
}

/** Los productos de una mesa: lo que ya tenia en el panel (copia) y lo que se le sumo sin internet. */
function productosDeMesa(copia, mesa) {
  const lista = (mesa.items || []).map((i) => ({
    nombre: i.nombre, cantidad: i.cantidad, subtotal: i.subtotal,
    opciones: (i.opciones || []).map((o) => ({ nombre: o.nombre, unidades: o.unidades, precio: o.precio })),
  }));
  for (const p of mesa.locales || []) {
    for (const l of p.carrito || []) {
      lista.push({
        nombre: nombreProducto(copia, l.producto_id), cantidad: l.cantidad,
        subtotal: precioUnidad(copia, l) * l.cantidad,
        opciones: (l.opciones || []).map((o) => ({ nombre: nombreOpcion(copia, o.id), unidades: o.unidades || 1, precio: 0 })),
        nota: l.nota || '',
      });
    }
  }
  return lista;
}

/** El texto de la cuenta. Con medio de pago es la cuenta final (cierre); sin el, la que se lleva a la mesa. */
function cuentaMesa(copia, mesa, { servicio = 0, medio = null, pagaCon = null } = {}) {
  const lineas = [];
  for (const i of productosDeMesa(copia, mesa)) {
    lineas.push(renglon(`${i.cantidad} ${i.nombre}`, i.subtotal));
    for (const o of i.opciones) lineas.push(o.precio > 0 ? renglon(conUnidades(o.nombre, o.unidades), o.precio) : conUnidades(o.nombre, o.unidades).slice(0, 32));
  }
  const total = (Number(mesa.consumo) || 0) + (Number(servicio) || 0);
  lineas.push('-'.repeat(32));
  lineas.push(renglon('Consumo', mesa.consumo));
  if (servicio > 0) lineas.push(renglon('Servicio', servicio));
  if (medio) {
    lineas.push('Pago: ' + medio.charAt(0).toUpperCase() + medio.slice(1));
    if (medio === 'efectivo' && Number(pagaCon) > total) {
      lineas.push(renglon('Paga con', pagaCon));
      lineas.push(renglon('Devuelta', Number(pagaCon) - total));
    }
  }
  return lineas.join('\n');
}

/** La cuenta como la fila que imprime la app (la plantilla la reconoce por el renglon de Consumo). */
function cuentaParaImprimir(mesa, texto, total, { cuando = new Date().toISOString(), id = 'cuenta-' + mesa.mesa, nota = '' } = {}) {
  return {
    id, created_at: cuando, numero: 'Mostrador', cliente: null, tipo_entrega: 'mesa', mesa: mesa.mesa,
    Barrio: 'Restaurante', Direccion: `Mesa ${mesa.mesa}`, nota: [nota, 'Sin internet'].filter(Boolean).join(' · '),
    valor: total, pedido: texto, _numeroDia: '',
  };
}

/** "2026-12-13" en Colombia: el contador de los pedidos sin internet empieza cada dia. */
function diaColombia(fecha) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(fecha || Date.now()));
}

// La misma cuenta en la ventana (total del carrito) y en el proceso principal (lo que se guarda e imprime).
const Pedido = { gruposDe, problemaOpciones, precioUnidad, costoEntrega, totales, payload, comanda, encabezado, paraImprimir, horaComanda, pesos, servicioDe, productosDeMesa, cuentaMesa, cuentaParaImprimir, diaColombia };
if (typeof module !== 'undefined' && module.exports) module.exports = Pedido;
else window.PedidoSinInternet = Pedido;
})();
