// =====================================================================
//  El modo sin internet de la app:
//   - Mira cada 15 s si llega al panel y a la base. Dos fallas seguidas
//     (o una al arrancar) = sin internet.
//   - Con internet: baja la copia del menu cada 5 min y envia los pedidos
//     que quedaron en la cola, uno por uno, con su codigo (el panel nunca
//     crea dos veces el mismo).
//   - Sin internet: deja tomar pedidos con la copia guardada, los guarda
//     en la cola y los imprime de una.
// =====================================================================
const P = require('./pedido');
const { diaColombia } = require('./guardado');

const CADA = 15000;
const COPIA_CADA = 5 * 60 * 1000;
const ESPERA = 6000;

function crearControl({ guardado, panelUrl, supabaseUrl, supabaseKey, supabase, negocio, imprimir, numeroDe, avisar, log = console }) {
  let online = null;          // null: todavia no se sabe
  let desde = null;           // desde cuando no hay internet
  let fallos = 0;
  let enviando = false;
  let ultimaCopia = 0;
  let timer = null;
  let ultimoEnvio = null;     // { enviados, facturas, pendientes, en } para el aviso de "volvio el internet"

  const conEspera = async (url, opciones = {}) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ESPERA);
    try { return await fetch(url, { ...opciones, signal: ctl.signal }); } finally { clearTimeout(t); }
  };

  async function alcanza() {
    try {
      const [panel, base] = await Promise.all([
        conEspera(`${panelUrl}/api/salud`, { cache: 'no-store' }),
        conEspera(`${supabaseUrl}/auth/v1/health`, { headers: { apikey: supabaseKey } }),
      ]);
      return panel.ok && base.ok;
    } catch { return false; }
  }

  async function token() {
    try {
      const { data } = await supabase.auth.getSession();
      return data && data.session ? data.session.access_token : null;
    } catch { return null; }
  }

  function estado() {
    const rid = negocio();
    const copia = rid ? guardado.leerCopia(rid) : null;
    const cola = rid ? guardado.leerCola(rid) : { pedidos: [] };
    return {
      online, desde,
      copia: copia ? {
        generado: copia.generado, productos: (copia.productos || []).length, mesas: (copia.mesas || []).length,
        abiertas: (copia.abiertas || []).length, barrios: (copia.barrios || []).length, facturacion: !!copia.facturacion,
      } : null,
      pedidos: cola.pedidos,
      porEnviar: cola.pedidos.filter((p) => p.estado !== 'enviado').length,
      ultimoEnvio,
    };
  }
  const avisarEstado = () => avisar('sin-internet', estado());

  async function comprobar() {
    const ok = await alcanza();
    if (ok) {
      fallos = 0;
      if (online !== true) { online = true; desde = null; log.info('[sin internet] volvio la conexion'); avisarEstado(); }
      await enviar();
      if (Date.now() - ultimaCopia > COPIA_CADA) await bajarCopia();
    } else {
      fallos++;
      if (online !== false && (fallos >= 2 || online === null)) {
        online = false; desde = new Date().toISOString(); ultimoEnvio = null;
        log.warn('[sin internet] no se llega al panel');
        avisarEstado();
      }
    }
  }

  async function bajarCopia() {
    const rid = negocio();
    const t = rid ? await token() : null;
    if (!t) return false;
    try {
      const r = await conEspera(`${panelUrl}/api/impresion/copia?restaurante_id=${rid}`, { headers: { authorization: `Bearer ${t}` } });
      if (!r.ok) { log.warn('[copia]', r.status); return false; }
      const copia = await r.json();
      guardado.guardarCopia(rid, copia);
      ultimaCopia = Date.now();
      avisarEstado();
      return true;
    } catch (e) { log.warn('[copia]', e.message); return false; }
  }

  /** Toma un pedido sin internet: lo guarda en la cola y lo imprime. */
  async function crearPedido(d) {
    const rid = negocio();
    if (!rid) throw new Error('Primero elige el negocio.');
    if (online === true) throw new Error('Con internet los pedidos se toman en el panel.');
    const copia = guardado.leerCopia(rid);
    if (!copia) throw new Error('Este PC aún no tiene la copia del menú. Se guarda sola la próxima vez que haya internet.');
    const carrito = (d.carrito || []).filter((l) => l && l.producto_id && l.cantidad > 0);
    if (!carrito.length) throw new Error('Agrega al menos un producto.');
    for (const l of carrito) {
      const prob = P.problemaOpciones(copia, l.producto_id, l.opciones);
      if (prob) throw new Error(prob);
    }
    const entrega = d.entrega || { tipo: 'recoger' };
    if (entrega.tipo === 'mesa' && !String(entrega.mesa || '').trim()) throw new Error('Escribe la mesa.');
    if (entrega.tipo === 'domicilio' && !entrega.barrio_id && !String(entrega.barrio_manual || '').trim()) throw new Error('Elige o escribe el barrio.');
    if (d.factura && (!d.factura.identificacion || !d.factura.nombre)) throw new Error('Para la factura faltan el documento y el nombre.');

    const cola = guardado.leerCola(rid);
    const hoy = diaColombia();
    if (cola.contador.dia !== hoy) cola.contador = { dia: hoy, n: 0 };
    cola.contador.n += 1;

    // A una mesa que ya tenia cuenta (en la copia o en otro pedido de hoy sin internet) se le suma.
    const mesa = entrega.tipo === 'mesa' ? String(entrega.mesa).trim() : '';
    const abierta = mesa ? (copia.abiertas || []).find((a) => a.mesa === mesa) : null;
    const otraHoy = mesa ? cola.pedidos.find((p) => p.entrega.tipo === 'mesa' && p.entrega.mesa === mesa && diaColombia(p.tomado_en) === hoy) : null;

    const t = P.totales(copia, carrito, entrega);
    const p = {
      id_local: 'pc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      numero: `S-${cola.contador.n}`,
      tomado_en: new Date().toISOString(),
      entrega: { ...entrega, ...(mesa ? { mesa } : {}) },
      carrito,
      cliente: (d.cliente || '').trim() || null,
      telefono: (d.telefono || '').replace(/\D/g, '') || null,
      nota: (d.nota || '').trim() || null,
      factura: d.factura || null,
      pedido_id: abierta ? abierta.pedido_id : null,
      adicion: !!(abierta || otraHoy),
      total_local: t.total,
      estado: 'por_enviar',
      intentos: 0,
      impreso: false,
    };
    // Primero queda guardado: si la impresora falla, el pedido no se pierde.
    cola.pedidos.push(p);
    guardado.guardarCola(rid, cola);
    let errorImpresion = null;
    try {
      await imprimir(P.paraImprimir(copia, p));
      p.impreso = true;
    } catch (e) { errorImpresion = e.message || String(e); }
    const c2 = guardado.leerCola(rid);
    const x = c2.pedidos.find((q) => q.id_local === p.id_local);
    if (x) { x.impreso = p.impreso; guardado.guardarCola(rid, c2); }
    avisarEstado();
    return { ok: true, numero: p.numero, total: t.total, impreso: p.impreso, errorImpresion };
  }

  async function reimprimir(idLocal) {
    const rid = negocio();
    const copia = guardado.leerCopia(rid);
    const p = guardado.leerCola(rid).pedidos.find((q) => q.id_local === idLocal);
    if (!p || !copia) throw new Error('Ese pedido ya no está en este PC.');
    await imprimir(P.paraImprimir(copia, p));
  }

  /** Envia la cola al panel, en orden. Se detiene si se cae otra vez o si la sesion ya no sirve. */
  async function enviar() {
    const rid = negocio();
    if (enviando || online !== true || !rid) return;
    const pendientes = guardado.leerCola(rid).pedidos.filter((p) => p.estado === 'por_enviar');
    if (!pendientes.length) return;
    const t = await token();
    if (!t) { avisar('aviso', 'Para enviar los pedidos sin internet, vuelve a iniciar sesión.'); return; }
    enviando = true;
    let enviados = 0, facturas = 0;
    try {
      for (const p of pendientes) {
        let r, j = {};
        try {
          r = await fetch(`${panelUrl}/api/impresion/sin-internet`, {
            method: 'POST',
            headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              restaurante_id: rid,
              id_local: p.id_local,
              tomado_en: p.tomado_en,
              pedido_id: p.pedido_id,
              cliente: p.cliente,
              telefono: p.telefono ? (p.telefono.length === 10 ? '57' + p.telefono : p.telefono) : null,
              pedido: P.payload(guardado.leerCopia(rid) || {}, p.carrito, p.entrega, p.nota),
              total_local: p.total_local,
              factura: p.factura,
            }),
          });
          j = await r.json().catch(() => ({}));
        } catch (e) { log.warn('[enviar] sin respuesta', e.message); break; }

        const cola = guardado.leerCola(rid);
        const x = cola.pedidos.find((q) => q.id_local === p.id_local);
        if (!x) continue;
        x.intentos = (x.intentos || 0) + 1;
        if (r.ok) {
          x.estado = 'enviado';
          x.enviado_en = new Date().toISOString();
          x.resultado = { pedido_id: j.pedido_id, tipo: j.tipo, total: j.total, factura: j.factura, factura_error: j.factura_error };
          try { x.resultado.numero_panel = await numeroDe(j.pedido_id); } catch {}
          x.error = null;
          enviados++;
          if (j.factura === 'emitida') facturas++;
          guardado.guardarCola(rid, cola);
          continue;
        }
        if (r.status === 401 || r.status === 403) {
          x.error = j.error || 'La sesión ya no sirve: vuelve a iniciar sesión.';
          guardado.guardarCola(rid, cola);
          avisar('aviso', 'Para enviar los pedidos sin internet, vuelve a iniciar sesión.');
          break;
        }
        // El panel esta ocupado con ese mismo pedido, o algo fallo de su lado: se intenta en la proxima vuelta.
        if (r.status >= 500 || (r.status === 409 && /ya se está enviando/.test(j.error || ''))) {
          x.error = null;
          guardado.guardarCola(rid, cola);
          break;
        }
        // El panel no lo acepta (por ejemplo, un producto que ya no existe): queda a la vista para pasarlo a mano.
        x.estado = 'rechazado';
        x.error = j.error || 'El panel no lo aceptó.';
        guardado.guardarCola(rid, cola);
      }
    } finally {
      enviando = false;
      const quedan = guardado.leerCola(rid).pedidos.filter((p) => p.estado !== 'enviado').length;
      if (enviados) {
        ultimoEnvio = { enviados, facturas, pendientes: quedan, en: new Date().toISOString() };
        ultimaCopia = 0; // las mesas abiertas cambiaron
      }
      avisarEstado();
    }
  }

  function reintentar(idLocal) {
    const rid = negocio();
    const cola = guardado.leerCola(rid);
    const x = cola.pedidos.find((q) => q.id_local === idLocal);
    if (x && x.estado === 'rechazado') { x.estado = 'por_enviar'; x.error = null; guardado.guardarCola(rid, cola); }
    avisarEstado();
    return enviar();
  }

  /** Quita de la lista un pedido que el panel no acepto (despues de pasarlo a mano). */
  function quitar(idLocal) {
    const rid = negocio();
    const cola = guardado.leerCola(rid);
    cola.pedidos = cola.pedidos.filter((q) => !(q.id_local === idLocal && q.estado === 'rechazado'));
    guardado.guardarCola(rid, cola);
    avisarEstado();
  }

  function iniciar() {
    if (timer) return;
    comprobar();
    timer = setInterval(() => comprobar().catch((e) => log.warn('[sin internet]', e.message)), CADA);
  }
  function detener() { if (timer) clearInterval(timer); timer = null; }
  /** Al cambiar de negocio: la copia de ese negocio se baja ya. */
  function cambioNegocio() { ultimaCopia = 0; avisarEstado(); if (online) bajarCopia(); }

  return {
    iniciar, detener, estado, crearPedido, reimprimir, reintentar, quitar, enviar, bajarCopia, cambioNegocio,
    copia: () => (negocio() ? guardado.leerCopia(negocio()) : null),
    // Solo para las pruebas: fija el estado de la conexion sin esperar al reloj.
    _fijar: (v) => { online = v; desde = v ? null : new Date().toISOString(); },
  };
}

module.exports = { crearControl };
