// =====================================================================
//  Lo que la app guarda en el PC para trabajar sin internet:
//   - copia-<negocio>.json: el menu, las mesas y los domicilios (la ultima
//     que bajo con internet; sobrevive a apagar el PC).
//   - cola-<negocio>.json: los pedidos tomados sin internet, hasta que el
//     panel los recibe. Los enviados se borran solos a los 7 dias.
//  Se escribe a un archivo temporal y luego se reemplaza: si se va la luz
//  a mitad, queda el archivo anterior entero, nunca uno a medias.
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIAS_ENVIADOS = 7;

function crear(carpeta) {
  fs.mkdirSync(carpeta, { recursive: true });
  const ruta = (nombre) => path.join(carpeta, nombre);

  function leer(nombre, porDefecto) {
    for (const f of [ruta(nombre), ruta(nombre) + '.tmp']) {
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
    }
    return porDefecto;
  }
  function escribir(nombre, datos) {
    const tmp = ruta(nombre) + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify(datos)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, ruta(nombre));
  }

  const archivoCopia = (rid) => `copia-${Number(rid)}.json`;
  const archivoCola = (rid) => `cola-${Number(rid)}.json`;

  return {
    leerCopia: (rid) => leer(archivoCopia(rid), null),
    guardarCopia: (rid, copia) => escribir(archivoCopia(rid), copia),

    leerCola(rid) {
      const c = leer(archivoCola(rid), null);
      return c && Array.isArray(c.pedidos) ? c : { pedidos: [], contador: { dia: '', n: 0 } };
    },
    guardarCola(rid, cola) {
      // Lo enviado hace mas de 7 dias ya esta en el panel: no hace falta tenerlo aqui.
      const limite = Date.now() - DIAS_ENVIADOS * 86400000;
      cola.pedidos = cola.pedidos.filter((p) => p.estado !== 'enviado' || new Date(p.enviado_en || p.tomado_en).getTime() > limite);
      escribir(archivoCola(rid), cola);
    },
  };
}

/** "2026-12-13" en Colombia: el contador de los pedidos sin internet empieza cada dia. */
function diaColombia(fecha) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(fecha || Date.now()));
}

module.exports = { crear, diaColombia, DIAS_ENVIADOS };
