// =====================================================================
//  La plantilla que llega del panel.
//
//  Las reglas de los tickets (plantilla.js) se bajan del panel: asi un
//  arreglo o un dato nuevo llega a todos los negocios sin instalar nada.
//  Este modulo decide si una plantilla bajada se puede usar y, al imprimir,
//  vuelve a la que trae la app si la bajada falla. Un pedido nunca se queda
//  sin imprimir por una plantilla mala.
//
//  Lo usan el PC (main.js, con require) y el celular (la ventana invisible
//  de Android, con <script>). Modulo PURO, como plantilla.js.
// =====================================================================
(function (raiz) {
  'use strict';

  /** Corre el codigo de una plantilla aparte y devuelve lo que exporta (sin tocar la global). */
  function evaluar(codigo) {
    const m = { exports: {} };
    // window y globalThis tapados: el codigo solo puede dejar su resultado en module.exports.
    new Function('module', 'exports', 'window', 'globalThis', String(codigo))(m, m.exports, undefined, undefined);
    return m.exports;
  }

  const esBytes = (a) => Array.isArray(a) && a.length > 40 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 255);

  /**
   * Arma los dos papeles de muestra con la plantilla y revisa que salgan bytes de impresora. true si sirve.
   * La prueba es de la app, no de la plantilla: una plantilla mala no puede aprobarse sola.
   */
  function autoprueba(P, base) {
    try {
      if (!P || typeof P !== 'object') return false;
      if (base && P.MOTOR !== base.MOTOR) return false;
      for (const f of ['normalizar', 'porDefecto', 'papeles', 'escpos', 'colsPorAncho', 'tipoDe', 'muestra', 'lineasDe', 'paginaHTML', 'estilosPapel', 'partirPorEstacion']) {
        if (typeof P[f] !== 'function') return false;
      }
      for (const tipo of ['comanda', 'cuenta']) {
        for (const entrega of ['domicilio', 'mesa']) {
          const pl = P.normalizar(P.porDefecto(tipo), tipo);
          const hojas = P.papeles(P.muestra(tipo, entrega), pl, { tipo, restauranteNombre: 'Prueba', numeroDia: 1 }, false);
          if (!Array.isArray(hojas) || !hojas.length) return false;
          for (const ancho of [58, 80]) if (!esBytes(P.escpos(hojas[0], P.colsPorAncho(ancho), null))) return false;
        }
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * base: la plantilla que trae la app. Devuelve:
   *   P()               la plantilla en uso (la bajada si sirvio, si no la base)
   *   usar(codigo, v)   prueba una plantilla bajada; true si quedo en uso
   *   version()         la version bajada en uso, o null si es la de la app
   *   conRespaldo(fn)   fn(P) con la de uso; si falla, fn(base)
   */
  function crear(base) {
    let activa = base;
    let version = null;
    return {
      base,
      P: () => activa,
      version: () => version,
      usar(codigo, v) {
        let nueva = null;
        try { nueva = evaluar(codigo); } catch (e) { nueva = null; }
        if (!autoprueba(nueva, base)) return false;
        activa = nueva;
        version = v || null;
        return true;
      },
      volverABase() { activa = base; version = null; },
      conRespaldo(fn) {
        if (activa === base) return fn(base);
        try {
          return fn(activa);
        } catch (e) {
          if (typeof console !== 'undefined') console.error('[plantilla] la del panel fallo, se usa la de la app:', e && e.message);
          return fn(base);
        }
      },
    };
  }

  const api = { evaluar, autoprueba, crear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.PlantillaViva = api;
})(typeof window !== 'undefined' ? window : globalThis);
