// La plantilla que llega del panel: que una mala nunca deje un pedido sin imprimir, y que un diseño con datos
// nuevos no le haga daño a las apps que todavía no se actualizan.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../plantilla.js');
const Viva = require('../plantilla-viva.js');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'plantilla.js'), 'utf8');
const ctx = { tipo: 'comanda', restauranteNombre: 'Prueba', numeroDia: 3 };

test('la plantilla de verdad pasa la prueba y queda en uso', () => {
  const v = Viva.crear(P);
  assert.strictEqual(v.usar(codigo, 'abc'), true);
  assert.notStrictEqual(v.P(), P);          // es otra copia, no la de la app
  assert.strictEqual(v.version(), 'abc');
});

test('una plantilla rota, vacía, de otro motor o que no arma papeles no se usa', () => {
  const v = Viva.crear(P);
  assert.strictEqual(v.usar('esto no es codigo (', 'x'), false);
  assert.strictEqual(v.usar('', 'x'), false);
  assert.strictEqual(v.usar(codigo.replace('const MOTOR = 1;', 'const MOTOR = 2;'), 'x'), false);
  assert.strictEqual(v.usar(codigo.replace('function escpos(renglones, cols, logo) {', 'function escpos(renglones, cols, logo) { return [];'), 'x'), false);
  assert.strictEqual(v.usar('module.exports = { MOTOR: 1 }', 'x'), false);
  assert.strictEqual(v.P(), P);
  assert.strictEqual(v.version(), null);
});

test('la plantilla bajada no toca las variables globales', () => {
  const antes = globalThis.Plantilla;
  Viva.crear(P).usar(codigo, 'abc');
  assert.strictEqual(globalThis.Plantilla, antes);
});

test('si la del panel falla con un pedido, se arma con la de la app', () => {
  const v = Viva.crear(P);
  // Pasa la prueba con las muestras, pero falla con un pedido de verdad (sin _tipo).
  assert.strictEqual(v.usar(codigo.replace('function tipoDe(p) {', 'function tipoDe(p) { if (!p._tipo) throw new Error("mala");'), 'mala'), true);
  const pedido = { id: 9, created_at: '2026-12-18T18:00:00Z', valor: 20000, pedido: '-Arepa: 1', numero: '3001234567' };
  const usadas = [];
  const bytes = v.conRespaldo((Q) => { usadas.push(Q === P ? 'app' : 'panel'); const t = Q.tipoDe(pedido); return Q.escpos(Q.papeles(pedido, Q.normalizar(Q.porDefecto(t), t), ctx, false)[0], 32, null); });
  assert.deepStrictEqual(usadas, ['panel', 'app']);
  assert.ok(bytes.length > 40);
});

test('el bloque «Otro dato del pedido» escribe el dato con su palabra, y nada si el pedido no lo trae', () => {
  const pl = P.normalizar({ bloques: [
    { tipo: 'dato', campo: 'medio_pago' },
    { tipo: 'dato', campo: 'pago_cliente', texto: 'Billete:' },
    { tipo: 'dato', campo: 'envio_guia' },
    { tipo: 'dato', campo: 'cliente_documento', rotulo: false },
  ] }, 'comanda');
  const p = { id: 1, created_at: '2026-12-18T18:00:00Z', pedido: '-Arepa: 1', medio_pago: 'transferencia', pago_cliente: '50000', cliente_documento: '1036' };
  const textos = P.armar(p, pl, ctx).filter((r) => r.k === 'txt').map((r) => r.t);
  assert.ok(textos.includes('Pago: Transferencia'));
  assert.ok(textos.includes('Billete: $50.000'));
  assert.ok(textos.includes('1036'));
  assert.ok(!textos.some((t) => /Guía/.test(t)));
});

test('un diseño con «Otro dato del pedido» sigue imprimiendo en las apps viejas (sin ese dato)', () => {
  const vieja = require('./antiguas/plantilla-1.3.1.js');
  const diseno = P.normalizar(P.porDefecto('comanda'), 'comanda');
  diseno.bloques.splice(3, 0, { ...P.bloqueNuevo('dato'), campo: 'medio_pago' });
  const pl = vieja.normalizar(JSON.parse(JSON.stringify(diseno)), 'comanda');
  assert.ok(!pl.bloques.some((b) => b.tipo === 'dato'));
  const pedido = { id: 9, created_at: '2026-12-18T18:00:00Z', valor: 20000, pedido: '-Arepa: 1', numero: '3001234567', medio_pago: 'efectivo' };
  const hojas = vieja.papeles(pedido, pl, ctx, false);
  assert.ok(vieja.escpos(hojas[0], 32, null).length > 40);
});
