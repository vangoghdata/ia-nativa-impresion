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
