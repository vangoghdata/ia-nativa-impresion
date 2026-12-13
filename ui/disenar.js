// =====================================================================
//  Ventana de diseno: la comanda de cocina y la cuenta del cliente.
//
//  La vista previa se arma aqui mismo con plantilla.js, el mismo modulo con
//  el que imprime main.js: lo que se ve es lo que sale. Cada cambio se
//  guarda solo, sin boton de "Guardar" que alguien pueda olvidar.
// =====================================================================
(() => {
  const P = window.Plantilla;
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  const NOMBRES_PAPEL = { comanda: 'la comanda', cuenta: 'la cuenta' };
  const TAMANOS = [[0, 'Normal'], [1, 'Mediano'], [2, 'Grande']];
  const ALINEA = [['izq', 'Izquierda'], ['centro', 'Centro'], ['der', 'Derecha']];
  const ESCALAS = [[0.4, 'Pequeño'], [0.6, 'Mediano'], [0.85, 'Grande']];
  const ROTULOS = {
    ubicacion: 'Domicilio:', cliente: 'Cliente:', telefono: 'Tel:', mesero: 'Atendió:',
    hora: 'Hora:', fecha: 'Fecha:', nota: 'Nota:', productos: 'Producto(s):',
  };

  let datos = null;          // { comanda, cuenta, contexto }
  let tab = 'comanda';
  let entrega = 'mesa';
  let abierto = null;        // id del bloque desplegado
  let arrastrado = null;
  const pendientes = {};

  const pl = () => datos[tab];
  const bloque = (id) => pl().bloques.find((b) => b.id === id);
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------- guardado automatico ----------
  function estadoGuardado(e) {
    const el = $('guardado');
    el.className = 'guardado' + (e === 'ok' ? ' ok' : e === 'err' ? ' err' : '');
    el.textContent = e === 'ok' ? 'Guardado ✓' : e === 'err' ? 'No se pudo guardar' : e === 'guardando' ? 'Guardando…' : '';
  }

  function guardar(t) {
    estadoGuardado('guardando');
    clearTimeout(pendientes[t]);
    pendientes[t] = setTimeout(async () => {
      try { await api.setPlantilla(t, datos[t]); estadoGuardado('ok'); }
      catch { estadoGuardado('err'); }
    }, 350);
  }

  /** Todo cambio pasa por aqui: modifica, repinta y guarda. */
  function cambiar(fn) {
    fn(pl());
    pintarLista();
    pintarVista();
    guardar(tab);
  }

  // ---------- textos de cada fila ----------
  function nombreDe(b) {
    if (b.tipo === 'linea') return b.caracter === '=' ? 'Línea doble' : 'Línea';
    return P.TIPOS[b.tipo].nombre;
  }

  function resumenDe(b) {
    if (b.tipo === 'texto') return b.texto ? '“' + b.texto.split('\n')[0] + '”' : 'Toca para escribir';
    if (b.tipo === 'linea') return b.caracter === '=' ? '════════' : '- - - - - - - -';
    if (b.tipo === 'espacio') return 'Renglón en blanco';
    if (b.tipo === 'logo') {
      if (!datos.contexto.logoUrl) return 'No hay logo subido en el panel';
      const e = ESCALAS.find(([v]) => v === Number(datos.contexto.logoEscala));
      return 'Tamaño ' + (e ? e[1].toLowerCase() : 'mediano');
    }
    if (b.tipo === 'productos') {
      const c = pl().cuerpo.productos;
      return 'Productos en tamaño ' + TAMANOS[c.size][1].toLowerCase() + (c.bold ? ', negrita' : '');
    }
    const partes = [TAMANOS[b.size][1]];
    if (b.bold) partes.push('negrita');
    if (b.underline) partes.push('subrayado');
    if (b.align === 'centro') partes.push('centrado');
    if (b.align === 'der') partes.push('a la derecha');
    return partes.join(', ');
  }

  // ---------- controles ----------
  const seg = (acc, id, opciones, actual) =>
    `<div class="seg">${opciones.map(([v, t]) =>
      `<button data-acc="${acc}" data-id="${esc(id)}" data-v="${esc(v)}" class="${String(v) === String(actual) ? 'on' : ''}">${t}</button>`).join('')}</div>`;

  const estiloControles = (acc, id, e, conAlinear) => `
    <div class="op"><label>Tamaño</label>${seg(acc + 'size', id, TAMANOS, e.size)}</div>
    <div class="op"><label>Letra</label><div class="chips">
      <button class="chip ${e.bold ? 'on' : ''}" data-acc="${acc}bold" data-id="${esc(id)}"><b>N</b>&nbsp; Negrita</button>
      <button class="chip ${e.underline ? 'on' : ''}" data-acc="${acc}underline" data-id="${esc(id)}"><u>S</u>&nbsp; Subrayado</button>
    </div></div>
    ${conAlinear ? `<div class="op"><label>Alineación</label>${seg('align', id, ALINEA, e.align)}</div>` : ''}`;

  function panelDe(b, idx, total) {
    const def = P.TIPOS[b.tipo];
    let h = '';
    if (def.ayuda) h += `<div class="nota">${esc(def.ayuda)}</div>`;

    if (b.tipo === 'logo') {
      h += `<div class="op"><label>Tamaño</label>${seg('escala', b.id, ESCALAS, Number(datos.contexto.logoEscala))}</div>
            <div class="nota">El tamaño del logo es el mismo en la comanda y en la cuenta.</div>`;
    } else if (b.tipo === 'productos') {
      if (def.rotulo) h += rotuloCtl(b);
      const c = pl().cuerpo;
      for (const [k, nom] of Object.entries(P.CUERPO)) {
        // La cuenta no viene partida por estacion: ese ajuste ahi no hace nada.
        if (k === 'estacion' && tab === 'cuenta') continue;
        h += `<div class="sub"><div class="tt">${esc(nom)}</div>${estiloControles('c', k, c[k], false)}</div>`;
      }
    } else if (b.tipo === 'texto') {
      h += `<textarea data-acc="texto" data-id="${esc(b.id)}" rows="2" maxlength="200" placeholder="Ej: NIT 900.123.456 · ¡Gracias por tu visita!">${esc(b.texto)}</textarea>`;
      h += estiloControles('', b.id, b, true);
    } else if (b.tipo === 'linea') {
      h += `<div class="op"><label>Tipo</label>${seg('caracter', b.id, [['-', 'Sencilla  - - -'], ['=', 'Doble  ═══']], b.caracter)}</div>`;
      h += `<div class="op"><label>Grosor</label><div class="chips"><button class="chip ${b.bold ? 'on' : ''}" data-acc="bold" data-id="${esc(b.id)}"><b>N</b>&nbsp; Gruesa</button></div></div>`;
    } else if (b.tipo !== 'espacio') {
      h += estiloControles('', b.id, b, true);
      if (def.rotulo) h += rotuloCtl(b);
    }

    h += `<div class="acciones">
      <button class="btn-sm" data-acc="arriba" data-id="${esc(b.id)}" ${idx === 0 ? 'disabled' : ''}>⤒ Poner de primero</button>
      <button class="btn-sm" data-acc="abajo" data-id="${esc(b.id)}" ${idx === total - 1 ? 'disabled' : ''}>⤓ Poner de último</button>
      ${def.unico ? '' : `<button class="btn-sm peligro" data-acc="quitar" data-id="${esc(b.id)}">Quitar</button>`}
    </div>`;
    return `<div class="panel">${h}</div>`;
  }

  function rotuloCtl(b) {
    let rot = ROTULOS[b.tipo] || '';
    if (b.tipo === 'ubicacion') {
      return `<label class="chk"><input type="checkbox" data-acc="rotulo" data-id="${esc(b.id)}" ${b.rotulo ? 'checked' : ''}> Escribir «Domicilio:» antes de la dirección</label>`;
    }
    if (b.tipo === 'valor') rot = tab === 'cuenta' ? 'TOTAL:' : 'Valor:';
    return `<label class="chk"><input type="checkbox" data-acc="rotulo" data-id="${esc(b.id)}" ${b.rotulo ? 'checked' : ''}> Escribir «${esc(rot)}» antes</label>`;
  }

  // ---------- lista ----------
  function pintarLista() {
    const bl = pl().bloques;
    $('lista').innerHTML = bl.map((b, i) => `
      <div class="fila ${b.visible ? '' : 'oculta'} ${abierto === b.id ? 'abierta' : ''}" data-fila="${esc(b.id)}">
        <div class="cab">
          <div class="asa" data-asa draggable="true" title="Arrastra para mover">⠿</div>
          <label class="sw" title="${b.visible ? 'Se imprime' : 'No se imprime'}">
            <input type="checkbox" data-acc="visible" data-id="${esc(b.id)}" ${b.visible ? 'checked' : ''} aria-label="Imprimir ${esc(nombreDe(b))}">
            <span></span>
          </label>
          <div class="cuerpoFila" data-acc="abrir" data-id="${esc(b.id)}">
            <div class="nom">${esc(nombreDe(b))}</div>
            <div class="res">${b.visible ? esc(resumenDe(b)) : 'No se imprime'}</div>
          </div>
          <button class="ico" data-acc="subir" data-id="${esc(b.id)}" ${i === 0 ? 'disabled' : ''} title="Subir" aria-label="Subir">▲</button>
          <button class="ico" data-acc="bajar" data-id="${esc(b.id)}" ${i === bl.length - 1 ? 'disabled' : ''} title="Bajar" aria-label="Bajar">▼</button>
          <button class="ico chev" data-acc="abrir" data-id="${esc(b.id)}" aria-label="Opciones">›</button>
        </div>
        ${abierto === b.id ? panelDe(b, i, bl.length) : ''}
      </div>`).join('');
  }

  // ---------- vista previa ----------
  function pintarVista() {
    const ctx = datos.contexto;
    const p = P.muestra(tab, entrega);
    const renglones = P.armar(p, pl(), {
      tipo: tab, restauranteNombre: ctx.restauranteNombre || 'Tu restaurante', numeroDia: 12,
    });
    const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body { margin:0; background:#fff; }
      html { width:max-content; }
      body { padding:16px 16px 10px; display:inline-block; }
      ${P.estilosPapel(ctx.anchoMM, 13)}
      [data-b] { cursor:pointer; border-radius:2px; }
      [data-b]:hover { background:#eef2ff; }
      [data-b].sel { background:#fef3c7; }
    </style></head><body>${P.paginaHTML(renglones, {
      anchoMM: ctx.anchoMM, logoUrl: ctx.logoUrl, logoEscala: ctx.logoEscala, marcarLogo: true,
    })}</body></html>`;
    $('vista').srcdoc = doc;
    $('ayudaVista').textContent = `Así sale en papel de ${ctx.anchoMM === 58 ? 58 : 80} mm. Toca un renglón para ajustarlo.`;
  }

  // Al cargar: alto a la medida, resaltar el bloque abierto y escuchar toques.
  $('vista').addEventListener('load', () => {
    const d = $('vista').contentDocument;
    if (!d) return;
    // El papel manda: ancho de 32 o 48 columnas, alto de lo que mida el ticket.
    const caja = d.body.getBoundingClientRect();
    $('vista').style.width = Math.ceil(caja.width) + 'px';
    $('vista').style.height = Math.ceil(d.documentElement.scrollHeight) + 'px';
    marcarEnVista();
    d.addEventListener('click', (e) => {
      const el = e.target.closest('[data-b]');
      if (!el) return;
      abrir(el.getAttribute('data-b'), true);
    });
  });

  function marcarEnVista() {
    const d = $('vista').contentDocument;
    if (!d) return;
    d.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
    if (abierto) d.querySelectorAll(`[data-b="${CSS.escape(abierto)}"]`).forEach((n) => n.classList.add('sel'));
  }

  function abrir(id, desdeVista) {
    abierto = abierto === id && !desdeVista ? null : id;
    pintarLista();
    marcarEnVista();
    if (desdeVista && abierto) {
      const fila = document.querySelector(`[data-fila="${CSS.escape(abierto)}"]`);
      if (fila) fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  // ---------- acciones de la lista ----------
  function mover(id, destino) {
    cambiar((x) => {
      const i = x.bloques.findIndex((b) => b.id === id);
      if (i < 0) return;
      const [b] = x.bloques.splice(i, 1);
      x.bloques.splice(Math.max(0, Math.min(destino, x.bloques.length)), 0, b);
    });
  }

  $('lista').addEventListener('click', (e) => {
    const el = e.target.closest('[data-acc]');
    if (!el || el.disabled) return;
    const acc = el.dataset.acc, id = el.dataset.id, v = el.dataset.v;
    if (acc === 'visible' || acc === 'rotulo' || acc === 'texto') return; // van por 'change' / 'input'
    const b = bloque(id);
    const i = pl().bloques.findIndex((x) => x.id === id);

    switch (acc) {
      case 'abrir': abrir(id); break;
      case 'subir': mover(id, i - 1); break;
      case 'bajar': mover(id, i + 1); break;
      case 'arriba': mover(id, 0); break;
      case 'abajo': mover(id, pl().bloques.length); break;
      case 'quitar': abierto = null; cambiar((x) => { x.bloques = x.bloques.filter((y) => y.id !== id); }); break;
      case 'size': cambiar(() => { b.size = Number(v); }); break;
      case 'bold': cambiar(() => { b.bold = !b.bold; }); break;
      case 'underline': cambiar(() => { b.underline = !b.underline; }); break;
      case 'align': cambiar(() => { b.align = v; }); break;
      case 'caracter': cambiar(() => { b.caracter = v; }); break;
      // Renglones de productos: id = productos | modificadores | estacion
      case 'csize': cambiar((x) => { x.cuerpo[id].size = Number(v); }); break;
      case 'cbold': cambiar((x) => { x.cuerpo[id].bold = !x.cuerpo[id].bold; }); break;
      case 'cunderline': cambiar((x) => { x.cuerpo[id].underline = !x.cuerpo[id].underline; }); break;
      case 'escala': {
        datos.contexto.logoEscala = Number(v);
        api.setLogo({ escala: Number(v) }).catch(() => {});
        pintarLista(); pintarVista();
        break;
      }
      default: break;
    }
  });

  $('lista').addEventListener('change', (e) => {
    const el = e.target;
    const b = bloque(el.dataset.id);
    if (!b) return;
    if (el.dataset.acc === 'visible') cambiar(() => { b.visible = el.checked; });
    if (el.dataset.acc === 'rotulo') cambiar(() => { b.rotulo = el.checked; });
  });

  // El texto libre se escribe sin repintar la lista: repintarla le quitaria
  // el cursor a quien esta escribiendo.
  $('lista').addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.acc !== 'texto') return;
    const b = bloque(el.dataset.id);
    if (!b) return;
    b.texto = el.value;
    const res = el.closest('.fila').querySelector('.res');
    if (res) res.textContent = resumenDe(b);
    pintarVista();
    guardar(tab);
  });

  // ---------- arrastrar ----------
  // Lo que se arrastra es el asa, no la fila: si la fila entera fuera
  // arrastrable, seleccionar texto dentro del panel se volveria una pelea.
  // La fila viaja como imagen, para que se vea que se mueve todo el bloque.
  $('lista').addEventListener('dragstart', (e) => {
    const asa = e.target.closest && e.target.closest('[data-asa]');
    if (!asa) { e.preventDefault(); return; }
    const fila = asa.closest('.fila');
    arrastrado = fila.dataset.fila;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', arrastrado);
    const r = fila.getBoundingClientRect();
    try { e.dataTransfer.setDragImage(fila, e.clientX - r.left, e.clientY - r.top); } catch {}
    requestAnimationFrame(() => fila.classList.add('arrastrando'));
  });
  const limpiarMarcas = () => document.querySelectorAll('.fila.antes, .fila.despues').forEach((n) => n.classList.remove('antes', 'despues'));
  $('lista').addEventListener('dragover', (e) => {
    if (!arrastrado) return;
    const fila = e.target.closest('.fila');
    if (!fila || fila.dataset.fila === arrastrado) return;
    e.preventDefault();
    const r = fila.getBoundingClientRect();
    limpiarMarcas();
    fila.classList.add(e.clientY < r.top + r.height / 2 ? 'antes' : 'despues');
  });
  $('lista').addEventListener('drop', (e) => {
    const fila = e.target.closest('.fila');
    if (!arrastrado || !fila) return;
    e.preventDefault();
    const antes = fila.classList.contains('antes');
    const destinoId = fila.dataset.fila;
    const origen = arrastrado;
    limpiarMarcas();
    cambiar((x) => {
      const i = x.bloques.findIndex((b) => b.id === origen);
      if (i < 0) return;
      const [b] = x.bloques.splice(i, 1);
      let j = x.bloques.findIndex((y) => y.id === destinoId);
      if (j < 0) j = x.bloques.length; else if (!antes) j += 1;
      x.bloques.splice(j, 0, b);
    });
  });
  $('lista').addEventListener('dragend', () => {
    arrastrado = null;
    limpiarMarcas();
    document.querySelectorAll('.fila.arrastrando').forEach((n) => n.classList.remove('arrastrando'));
  });

  // ---------- agregar ----------
  document.querySelectorAll('[data-nuevo]').forEach((btn) => {
    btn.onclick = () => {
      const nuevo = P.bloqueNuevo(btn.dataset.nuevo);
      if (!nuevo) return;
      // Entra debajo del que esta abierto, que es donde esta mirando la
      // persona; si no hay ninguno, al final.
      const i = abierto ? pl().bloques.findIndex((b) => b.id === abierto) : -1;
      abierto = nuevo.tipo === 'espacio' ? abierto : nuevo.id;
      cambiar((x) => { x.bloques.splice(i >= 0 ? i + 1 : x.bloques.length, 0, nuevo); });
      const fila = document.querySelector(`[data-fila="${CSS.escape(nuevo.id)}"]`);
      if (fila) {
        fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        const ta = fila.querySelector('textarea');
        if (ta) ta.focus();
      }
    };
  });

  // ---------- pestanas y vista ----------
  function ponerTab(t) {
    tab = t;
    abierto = null;
    $('tabComanda').classList.toggle('on', t === 'comanda');
    $('tabCuenta').classList.toggle('on', t === 'cuenta');
    $('tabComanda').setAttribute('aria-selected', String(t === 'comanda'));
    $('tabCuenta').setAttribute('aria-selected', String(t === 'cuenta'));
    $('tituloLista').textContent = `Qué sale en ${NOMBRES_PAPEL[t]} y en qué orden`;
    mensaje('');
    pintarLista();
    pintarVista();
  }
  $('tabComanda').onclick = () => ponerTab('comanda');
  $('tabCuenta').onclick = () => ponerTab('cuenta');

  $('segEntrega').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ent]');
    if (!b) return;
    entrega = b.dataset.ent;
    $('segEntrega').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    pintarVista();
  });

  function mensaje(t, tipo) { const m = $('msg'); m.textContent = t || ''; m.className = 'msg' + (tipo ? ' ' + tipo : ''); }

  $('btnPrueba').onclick = async () => {
    if (!datos.contexto.printerName) { mensaje('Primero elige una impresora en la ventana principal.', 'err'); return; }
    $('btnPrueba').disabled = true;
    mensaje('Enviando a la impresora…');
    try {
      // Que la prueba salga con lo ultimo que se toco, aunque el guardado
      // automatico todavia no haya corrido.
      clearTimeout(pendientes[tab]);
      await api.setPlantilla(tab, datos[tab]);
      estadoGuardado('ok');
      await api.testPrintPlantilla(tab, entrega);
      mensaje('Listo. Revisa la impresora.', 'ok');
    } catch (e) { mensaje('No se pudo imprimir: ' + (e && e.message ? e.message : e), 'err'); }
    $('btnPrueba').disabled = false;
  };

  $('btnRestaurar').onclick = async () => {
    if (!confirm(`¿Volver ${NOMBRES_PAPEL[tab]} al diseño con el que venía la app? Se pierde lo que cambiaste en esta pestaña.`)) return;
    clearTimeout(pendientes[tab]);
    datos[tab] = await api.restaurarPlantilla(tab);
    abierto = null;
    estadoGuardado('ok');
    pintarLista();
    pintarVista();
    mensaje('Diseño original restaurado.', 'ok');
  };

  // ---------- carga ----------
  async function cargar() {
    datos = await api.getPlantillas();
    const c = datos.contexto;
    $('rest').textContent = c.restauranteNombre
      ? `${c.restauranteNombre} · los cambios se guardan solos`
      : 'Elige un restaurante en la ventana principal';
    $('btnPrueba').title = c.printerName ? '' : 'Elige una impresora en la ventana principal';
    ponerTab(tab);
  }
  api.onPlantillasCambio(cargar);
  cargar();
})();
