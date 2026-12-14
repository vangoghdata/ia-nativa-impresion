// Pruebas del modo sin internet: lo que puede costarle al negocio (que el pedido no se pierda, que no se cree dos
// veces, que el total y la comanda salgan bien y que lo rechazado quede a la vista). Se corren con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../sin-internet/pedido');
const G = require('../sin-internet/guardado');
const { crearControl } = require('../sin-internet/control');

const copia = {
  generado: '2026-12-13T22:00:00.000Z',
  negocio: { id: 10, nombre: 'Asados de prueba' },
  productos: [
    { id: 1, nombre: 'Hamburguesa clásica', categoria: 'Hamburguesas', precio: 25000, disponible: true, estacion: { nombre: 'Cocina', orden: 1 } },
    { id: 2, nombre: 'Coca Cola 400 ml', categoria: 'Bebidas', precio: 4000, disponible: true, estacion: { nombre: 'Bar', orden: 2 } },
    { id: 3, nombre: 'Papas', categoria: 'Acompañantes', precio: 8000, disponible: true, estacion: { nombre: 'Cocina', orden: 1 } },
  ],
  grupos: [
    { id: 10, nombre: 'Término', min: 1, max: 1, gratis: 0, orden: 1 },
    { id: 11, nombre: 'Adiciones', min: 0, max: 3, gratis: 1, orden: 2 },
  ],
  opciones: [
    { id: 100, grupo_id: 10, nombre: 'Término medio', precio: 0, disponible: true },
    { id: 101, grupo_id: 10, nombre: 'Bien asado', precio: 0, disponible: true },
    { id: 110, grupo_id: 11, nombre: 'Queso', precio: 3000, disponible: true },
    { id: 111, grupo_id: 11, nombre: 'Tocineta', precio: 5000, disponible: true },
  ],
  vinculos: [{ producto_id: 1, grupo_id: 10 }, { producto_id: 1, grupo_id: 11 }],
  mesas: ['1', '2', '7'],
  abiertas: [{ pedido_id: 900, mesa: '2', total: 30000, servicio: null, items: [{ nombre: 'Bandeja paisa', cantidad: 1, subtotal: 30000, opciones: [] }] }],
  servicio_pct: 10,
  barrios: [{ id: 5, nombre: 'Palermo', costo: 5000 }],
  facturacion: true,
  clientes_factura: [],
};

const hamburguesa = { producto_id: 1, cantidad: 2, opciones: [{ id: 100 }, { id: 110 }, { id: 111 }], nota: 'Sin cebolla' };

test('el total: la opción gratis es la más barata y suma el domicilio', () => {
  // 25.000 + queso gratis + tocineta 5.000 = 30.000 por unidad
  assert.equal(P.precioUnidad(copia, hamburguesa), 30000);
  const t = P.totales(copia, [hamburguesa, { producto_id: 2, cantidad: 1, opciones: [] }], { tipo: 'domicilio', barrio_id: 5 });
  assert.deepEqual(t, { subtotal: 64000, domicilio: 5000, total: 69000 });
  assert.equal(P.totales(copia, [], { tipo: 'domicilio', barrio_manual: 'Otro', domicilio_manual: 7000 }).total, 7000);
});

test('las opciones obligatorias y el máximo se revisan', () => {
  assert.equal(P.problemaOpciones(copia, 1, []), 'Elige término.');
  assert.equal(P.problemaOpciones(copia, 1, [{ id: 100 }, { id: 101 }]), 'En Término van máximo 1.');
  assert.equal(P.problemaOpciones(copia, 1, [{ id: 101 }]), null);
  assert.equal(P.problemaOpciones(copia, 2, []), null);
});

test('el pedido sale con el formato que recibe el panel', () => {
  const p = P.payload(copia, [hamburguesa], { tipo: 'mesa', mesa: ' 7 ' }, ' Rápido ');
  assert.deepEqual(p.entrega, { tipo: 'mesa', mesa: '7' });
  assert.equal(p.items[0].nombre, 'Hamburguesa clásica');
  assert.deepEqual(p.items[0].modificadores[1], { modificador_id: 110, nombre: 'Queso', unidades_por_producto: 1 });
  assert.equal(p.nota_general, 'Rápido');
  assert.deepEqual(p.cupones, []);
  const d = P.payload(copia, [hamburguesa], { tipo: 'domicilio', barrio_manual: 'La Paz', domicilio_manual: '6000', direccion: 'Cl 1' }, '');
  assert.deepEqual(d.entrega, { tipo: 'domicilio', barrio_manual: 'La Paz', domicilio_manual: 6000, direccion: 'Cl 1' });
});

test('la comanda: igual que la del panel, partida por estación', () => {
  const una = P.comanda(copia, [{ producto_id: 3, cantidad: 1, opciones: [] }], 'Mesa 7', '2026-12-14T00:45:00Z');
  assert.equal(una, '-Papas: 1');
  const dos = P.comanda(copia, [hamburguesa, { producto_id: 2, cantidad: 3, opciones: [] }], 'Mesa 7', '2026-12-14T00:45:00Z');
  assert.match(dos, /^={32}\nCOCINA {2}· {2}Mesa 7\n07:45 pm\n={32}\n-Hamburguesa clásica: 2\n {3}• Término medio\n {3}• Queso\n {3}• Tocineta\n {3}✏️ Sin cebolla/);
  assert.match(dos, /✂[\s\S]*BAR {2}· {2}Mesa 7[\s\S]*-Coca Cola 400 ml: 3$/);
});

const carpeta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ian-sin-internet-'));

test('lo guardado sobrevive y lo enviado viejo se borra solo', () => {
  const dir = carpeta();
  const g = G.crear(dir);
  g.guardarCopia(10, copia);
  assert.equal(G.crear(dir).leerCopia(10).productos.length, 3);
  const viejo = new Date(Date.now() - 8 * 86400000).toISOString();
  g.guardarCola(10, { contador: { dia: '', n: 0 }, pedidos: [
    { id_local: 'a', estado: 'enviado', tomado_en: viejo, enviado_en: viejo },
    { id_local: 'b', estado: 'por_enviar', tomado_en: viejo },
    { id_local: 'c', estado: 'enviado', tomado_en: new Date().toISOString(), enviado_en: new Date().toISOString() },
  ] });
  assert.deepEqual(g.leerCola(10).pedidos.map((p) => p.id_local), ['b', 'c']);
  // Un archivo dañado no tumba la app: arranca con la cola vacía.
  fs.writeFileSync(path.join(dir, 'cola-11.json'), '{roto');
  assert.deepEqual(g.leerCola(11).pedidos, []);
});

function armar({ respuestas = [], impresoraFalla = false } = {}) {
  const g = G.crear(carpeta());
  g.guardarCopia(10, copia);
  const impresos = [], enviados = [];
  const avisos = [];
  global.fetch = async (url, op = {}) => {
    if (String(url).includes('/api/impresion/sin-internet')) {
      const cuerpo = JSON.parse(op.body);
      enviados.push(cuerpo);
      const r = respuestas.shift() || { status: 200, j: { ok: true, pedido_id: 500 + enviados.length, tipo: 'nuevo', total: cuerpo.total_local, factura: cuerpo.factura ? 'emitida' : 'no' } };
      if (r.red) throw new Error('sin red');
      return { ok: r.status === 200, status: r.status, json: async () => r.j };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const control = crearControl({
    guardado: g, panelUrl: 'http://panel', supabaseUrl: 'http://base', supabaseKey: 'k',
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
    negocio: () => 10,
    imprimir: async (p) => { if (impresoraFalla) throw new Error('Sin papel'); impresos.push(p); },
    numeroDe: async (id) => id - 400,
    avisar: (tipo, datos) => avisos.push({ tipo, datos }),
    log: { info() {}, warn() {} },
  });
  return { g, control, impresos, enviados, avisos };
}

test('sin internet: el pedido queda guardado, se imprime y lleva su número del día', async () => {
  const { g, control, impresos } = armar();
  control._fijar(false);
  const r = await control.crearPedido({ carrito: [hamburguesa], entrega: { tipo: 'recoger' }, cliente: 'Andrés' });
  assert.equal(r.numero, 'S-1');
  assert.equal(r.total, 60000);
  assert.equal(impresos.length, 1);
  assert.equal(impresos[0]._numeroDia, 'S-1');
  assert.match(impresos[0].nota, /Tomado sin internet/);
  const r2 = await control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'mesa', mesa: '2' } });
  assert.equal(r2.numero, 'S-2');
  const cola = g.leerCola(10).pedidos;
  assert.equal(cola.length, 2);
  assert.equal(cola[1].pedido_id, 900, 'la mesa 2 ya tenía cuenta abierta: se le suma');
  assert.equal(cola[1].adicion, true);
  assert.match(impresos[1].nota, /Adición a la mesa/);
});

test('si la impresora falla, el pedido igual queda guardado para enviarse', async () => {
  const { g, control } = armar({ impresoraFalla: true });
  control._fijar(false);
  const r = await control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' } });
  assert.equal(r.impreso, false);
  assert.equal(r.errorImpresion, 'Sin papel');
  assert.equal(g.leerCola(10).pedidos[0].estado, 'por_enviar');
});

test('con internet no se toman pedidos aquí, y lo incompleto no se guarda', async () => {
  const { g, control } = armar();
  control._fijar(true);
  await assert.rejects(control.crearPedido({ carrito: [hamburguesa], entrega: { tipo: 'recoger' } }), /se toman en el panel/);
  control._fijar(false);
  await assert.rejects(control.crearPedido({ carrito: [{ producto_id: 1, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' } }), /Elige término/);
  await assert.rejects(control.crearPedido({ carrito: [hamburguesa], entrega: { tipo: 'mesa', mesa: ' ' } }), /Escribe la mesa/);
  assert.equal(g.leerCola(10).pedidos.length, 0);
});

test('al volver el internet: se envían en orden, una sola vez, con la factura', async () => {
  const { g, control, enviados } = armar();
  control._fijar(false);
  await control.crearPedido({ carrito: [hamburguesa], entrega: { tipo: 'recoger' } });
  await control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' }, factura: { tipo_documento: '13', identificacion: '1020456789', nombre: 'Laura Gómez', correo: 'l@x.co' } });
  control._fijar(true);
  await control.enviar();
  assert.equal(enviados.length, 2);
  assert.equal(enviados[0].pedido.items[0].producto_id, 1);
  assert.equal(enviados[1].factura.identificacion, '1020456789');
  const cola = g.leerCola(10).pedidos;
  assert.deepEqual(cola.map((p) => p.estado), ['enviado', 'enviado']);
  assert.equal(cola[1].resultado.factura, 'emitida');
  assert.equal(cola[0].resultado.numero_panel, 101);
  assert.deepEqual({ ...control.estado().ultimoEnvio, en: 0 }, { enviados: 2, facturas: 1, pendientes: 0, en: 0 });
  await control.enviar();
  assert.equal(enviados.length, 2, 'lo enviado no se vuelve a mandar');
});

test('si se corta a mitad, lo que falta sigue en la cola; lo rechazado queda a la vista', async () => {
  const { g, control, enviados } = armar({ respuestas: [{ status: 200, j: { ok: true, pedido_id: 1 } }, { red: true }] });
  control._fijar(false);
  for (let i = 0; i < 3; i++) await control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' } });
  control._fijar(true);
  await control.enviar();
  assert.deepEqual(g.leerCola(10).pedidos.map((p) => p.estado), ['enviado', 'por_enviar', 'por_enviar']);
  // El mismo código viaja de nuevo: el panel lo reconoce y no lo crea dos veces.
  const codigo = enviados[1].id_local;
  await control.enviar();
  assert.equal(enviados[2].id_local, codigo);
  assert.deepEqual(g.leerCola(10).pedidos.map((p) => p.estado), ['enviado', 'enviado', 'enviado']);
  const c = armar({ respuestas: [{ status: 409, j: { error: 'No se pudo crear: Coca Cola ya no existe' } }] });
  c.control._fijar(false);
  await c.control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' } });
  c.control._fijar(true);
  await c.control.enviar();
  const x = c.g.leerCola(10).pedidos[0];
  assert.equal(x.estado, 'rechazado');
  assert.match(x.error, /ya no existe/);
  c.control.quitar(x.id_local);
  assert.equal(c.g.leerCola(10).pedidos.length, 0);
});

test('sin sesión no se envía nada y se pide entrar otra vez', async () => {
  const { control, enviados, avisos } = armar({ respuestas: [{ status: 401, j: { error: 'No autorizado' } }] });
  control._fijar(false);
  await control.crearPedido({ carrito: [{ producto_id: 2, cantidad: 1, opciones: [] }], entrega: { tipo: 'recoger' } });
  control._fijar(true);
  await control.enviar();
  assert.equal(enviados.length, 1);
  assert.equal(control.estado().pedidos[0].estado, 'por_enviar');
  assert.ok(avisos.some((a) => a.tipo === 'aviso' && /iniciar sesión/.test(a.datos)));
});

test('mesas sin internet: se suman productos, sale la cuenta y se cierra con el servicio y cómo pagó', async () => {
  const { g, control, impresos, enviados } = armar();
  control._fijar(false);
  const coca = { producto_id: 2, cantidad: 1, opciones: [] };
  assert.deepEqual(control.mesasAbiertas().map((m) => [m.mesa, m.consumo]), [['2', 30000]]);

  await control.crearPedido({ carrito: [coca], entrega: { tipo: 'mesa', mesa: '2' } });
  await control.crearPedido({ carrito: [{ producto_id: 3, cantidad: 1, opciones: [] }], entrega: { tipo: 'mesa', mesa: '7' } });
  await control.crearPedido({ carrito: [coca], entrega: { tipo: 'mesa', mesa: '7' } });
  let cola = g.leerCola(10).pedidos;
  assert.deepEqual(cola.map((p) => p.adicion), [true, false, true], 'la 7 se abrió sin internet y luego se le sumó');
  assert.deepEqual(control.mesasAbiertas().map((m) => [m.mesa, m.consumo]), [['2', 34000], ['7', 12000]]);

  // La cuenta para la mesa: lo del panel y lo de aquí, con el 10 % de servicio redondeado a la centena.
  const c = await control.imprimirCuenta({ mesa: '2' });
  assert.equal(c.total, 37400);
  const cuenta = impresos[impresos.length - 1].pedido;
  assert.match(cuenta, /1 Bandeja paisa\s+\$30\.000/);
  assert.match(cuenta, /1 Coca Cola 400 ml\s+\$4\.000/);
  assert.match(cuenta, /Consumo\s+\$34\.000\nServicio\s+\$3\.400/);
  assert.equal(g.leerCola(10).pedidos.length, 3, 'pedir la cuenta no guarda nada');

  await assert.rejects(control.cerrarMesa({ mesa: '7', medio: 'efectivo', pagaCon: 10000, servicio: 'pct' }), /no alcanza/);
  const r = await control.cerrarMesa({ mesa: '2', medio: 'efectivo', pagaCon: 50000, servicio: 'pct' });
  assert.equal(r.total, 37400);
  assert.equal(r.devuelta, 12600);
  const final = impresos[impresos.length - 1].pedido;
  assert.match(final, /Pago: Efectivo\nPaga con\s+\$50\.000\nDevuelta\s+\$12\.600$/);
  await control.cerrarMesa({ mesa: '7', medio: 'datafono', servicio: 'no' });
  assert.deepEqual(control.mesasAbiertas(), [], 'cerradas, ya no aparecen');
  await assert.rejects(control.cerrarMesa({ mesa: '9', medio: 'datafono' }), /no tiene la cuenta abierta/);

  // Otra gente en la 7 después de cerrarla: cuenta nueva, no una adición.
  await control.crearPedido({ carrito: [coca], entrega: { tipo: 'mesa', mesa: '7' } });
  cola = g.leerCola(10).pedidos;
  assert.equal(cola[cola.length - 1].adicion, false);

  // Al volver el internet se envían en el orden en que pasaron.
  control._fijar(true);
  await control.enviar();
  assert.deepEqual(enviados.map((e) => e.tipo || (e.pedido_id ? 'adicion' : 'pedido')), ['adicion', 'pedido', 'pedido', 'cierre', 'cierre', 'pedido']);
  assert.deepEqual(
    { mesa: enviados[3].mesa, pedido_id: enviados[3].pedido_id, servicio: enviados[3].servicio, medio: enviados[3].medio_pago, paga_con: enviados[3].paga_con },
    { mesa: '2', pedido_id: 900, servicio: null, medio: 'efectivo', paga_con: 50000 },
    'con el % del negocio, el panel lo calcula sobre lo que tiene'
  );
  assert.deepEqual({ servicio: enviados[4].servicio, medio: enviados[4].medio_pago, pedido_id: enviados[4].pedido_id }, { servicio: 0, medio: 'datafono', pedido_id: null });
  assert.deepEqual(control.mesasAbiertas().map((m) => m.mesa), ['7'], 'con la copia vieja, lo enviado igual cuenta');

  // Reimprimir un cierre saca la misma cuenta final.
  const cierre = g.leerCola(10).pedidos.find((p) => p.tipo === 'cierre');
  await control.reimprimir(cierre.id_local);
  assert.equal(impresos[impresos.length - 1].pedido, final);
});
