// Lo que puede costarle al negocio en el papel: que un diseño viejo salga igual, y que las copias y las
// estaciones saquen los papeles que son.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../plantilla.js');

const pedido = {
  id: 7, created_at: '2026-12-17T18:00:00Z', valor: 30000, nota: 'Sin hielo', mesa: '5',
  pedido: '=====\nCOCINA\n=====\n-Hamburguesa: 1\n✂\n=====\nBAR\n=====\n-Limonada: 2',
};
const ctx = { tipo: 'comanda', restauranteNombre: 'Prueba', numeroDia: 3 };

test('un diseño sin opciones imprime una copia con 4 renglones al final', () => {
  const pl = P.normalizar({ version: 1, bloques: P.porDefecto('comanda').bloques }, 'comanda');
  const hojas = P.papeles(pedido, pl, ctx, false);
  assert.strictEqual(hojas.length, 1);
  const b = P.escpos(hojas[0], 32, null);
  assert.deepStrictEqual(b.slice(-7), [0x0A, 0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x01].slice(-7));
});

test('partir por estación con 2 copias saca 4 papeles, cada uno con su parte', () => {
  const pl = P.normalizar({ ...P.porDefecto('comanda'), opciones: { copias: 2, lineasFinal: 4 } }, 'comanda');
  const hojas = P.papeles(pedido, pl, ctx, true);
  assert.strictEqual(hojas.length, 4);
  const texto = (h) => h.map((r) => r.t || '').join('\n');
  assert.match(texto(hojas[0]), /Hamburguesa/);
  assert.doesNotMatch(texto(hojas[0]), /Limonada/);
  assert.match(texto(hojas[1]), /Limonada/);
});

test('el tamaño va también con ESC ! para las impresoras que no entienden GS !', () => {
  const pl = P.normalizar(P.porDefecto('comanda'), 'comanda');
  const b = P.escpos([{ k: 'txt', t: 'GRANDE', size: 2, bold: true, underline: false, align: 'izq' }, { k: 'txt', t: 'medio', size: 1, bold: false, underline: false, align: 'izq' }], 32, null);
  const tiene = (seq) => b.some((_, i) => seq.every((v, k) => b[i + k] === v));
  assert.ok(pl.bloques.length > 0);
  assert.ok(tiene([0x1B, 0x21, 0x38]), 'grande y negrita con ESC !');
  assert.ok(tiene([0x1D, 0x21, 0x11]), 'grande con GS !');
  assert.ok(tiene([0x1B, 0x21, 0x10]), 'medio con ESC !');
});

// El pedido 39405 de La Refresa: salió sin el valor del domicilio con el diseño del panel.
const domicilio = {
  id: 39405, created_at: '2026-12-18T19:51:59Z', valor: '19000.00', subtotal: '12500', descuentos: [], tipo_entrega: 'domicilio',
  Barrio: 'FÁTIMA', Direccion: 'Calle 68 no 33 61', numero: '3146671822', nota: 'Ninguna',
  pedido: '-Refresitas: 1\n   • Milo\n   • Barquillos',
};
const texto = (hojas) => hojas[0].filter((r) => r.k === 'txt').map((r) => r.t + (r.der ? ' ' + r.der : '')).join('\n');

test('un domicilio sale con su valor, también con un diseño guardado antes de existir el renglón', () => {
  const viejo = P.porDefecto('comanda');
  viejo.bloques = viejo.bloques.filter((b) => b.tipo !== 'domicilio');
  for (const pl of [P.normalizar(P.porDefecto('comanda'), 'comanda'), P.normalizar(viejo, 'comanda')]) {
    const t = texto(P.papeles(domicilio, pl, ctx, false));
    assert.match(t, /Valor domicilio: \$6\.500/);
    assert.ok(t.indexOf('Valor domicilio') > t.indexOf('Tel:') && t.indexOf('Valor domicilio') < t.indexOf('Valor: '), t);
  }
});

test('el valor del domicilio resta el servicio y suma los descuentos; nada si no es domicilio, no trae subtotal o es la cuenta', () => {
  assert.strictEqual(P.costoDomicilio({ ...domicilio, valor: 37500, subtotal: 64000, descuentos: [{ monto: 32000, nivel: 'item' }] }), 5500);
  assert.strictEqual(P.costoDomicilio({ ...domicilio, descuentos: '[{"monto":1000}]' }), 7500);
  assert.strictEqual(P.costoDomicilio({ ...domicilio, tipo_entrega: 'mesa' }), 0);
  assert.strictEqual(P.costoDomicilio({ ...domicilio, subtotal: undefined }), 0);
  assert.strictEqual(P.costoDomicilio({ ...domicilio, subtotal: undefined, domicilio_manual: 8000 }), 8000);
  const pl = P.normalizar(P.porDefecto('cuenta'), 'cuenta');
  assert.doesNotMatch(texto(P.papeles(domicilio, pl, { ...ctx, tipo: 'cuenta' }, false)), /Valor domicilio/);
});

test('quien ocultó el renglón no lo vuelve a ver, y la cocina sin precios tampoco lo imprime', () => {
  const pl = P.normalizar(P.porDefecto('comanda'), 'comanda');
  pl.bloques.find((b) => b.tipo === 'domicilio').visible = false;
  assert.doesNotMatch(texto(P.papeles(domicilio, P.normalizar(pl, 'comanda'), ctx, false)), /Valor domicilio/);
  const sinPrecio = P.porDefecto('comanda', { precioCocina: false });
  sinPrecio.bloques = sinPrecio.bloques.filter((b) => b.tipo !== 'domicilio');
  assert.doesNotMatch(texto(P.papeles(domicilio, P.normalizar(sinPrecio, 'comanda'), ctx, false)), /Valor domicilio/);
});

// El pedido 39428 de Dela Candela: en el POS escribieron dos celulares y quedaron pegados; el ticket no lo imprimió.
test('el teléfono sale aunque sean dos celulares pegados; un id de WhatsApp o «Mostrador» no', () => {
  const pl = P.normalizar(P.porDefecto('comanda'), 'comanda');
  const tel = (numero) => (texto(P.papeles({ ...domicilio, numero }, pl, ctx, false)).match(/Tel: (.*)/) || [])[1] || '';
  assert.strictEqual(tel('31273400923142381361'), '3127340092 / 3142381361');
  assert.strictEqual(tel('573146671822'), '573146671822');
  assert.strictEqual(tel('314 667 1822 ext 2'), '314 667 1822 ext 2');
  assert.strictEqual(tel('CO.2751119315273853'), '');
  assert.strictEqual(tel('Mostrador'), '');
});
