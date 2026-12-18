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
