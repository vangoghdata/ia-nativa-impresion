// =====================================================================
//  Plantillas de impresion: que sale en la comanda y en la cuenta, en que
//  orden y con que estilo.
//
//  Modulo PURO: sin require, sin Buffer, sin DOM. Lo usan main.js para
//  imprimir y la ventana de diseno para la vista previa. Como los dos
//  pasan por las mismas funciones -incluido el corte de renglones-, lo
//  que se ve en la vista previa es lo que sale en el papel.
//
//  Un ticket se arma en tres pasos:
//    1. armar()     pedido + plantilla  -> renglones (que va y con que estilo)
//    2. lineasDe()  renglon + ancho     -> texto ya cortado y alineado
//    3. un "pintor" que pone esas lineas en ESC/POS (main.js) o HTML (aqui)
// =====================================================================
(function (raiz) {
  'use strict';

  const VERSION = 1;

  // El trato con las apps (PC y celular): las funciones que llaman y lo que
  // devuelven. Las apps bajan esta plantilla del panel y solo usan una con su
  // mismo MOTOR; si alguna vez cambia el trato, sube este numero y hace falta
  // version nueva de las apps (mientras tanto siguen con la que traen).
  const MOTOR = 1;

  // ---------- catalogo de bloques ----------
  //  unico:   solo puede estar una vez (los datos del pedido)
  //  estilo:  admite tamano / negrita / alineacion
  //  rotulo:  texto que puede ir antes del dato ("Cliente: Laura")
  //  ayuda:   aclaracion corta para la ventana de diseno
  const TIPOS = {
    logo:        { nombre: 'Logo', unico: true, estilo: false, ayuda: 'El que subiste en el panel' },
    restaurante: { nombre: 'Nombre del restaurante', unico: true },
    etiqueta:    { nombre: 'Aviso de adición o reserva', unico: true, ayuda: 'Solo sale cuando aplica' },
    ubicacion:   { nombre: 'Mesa o dirección', unico: true, rotulo: 'Domicilio: ', ayuda: 'Mesa 5 · Para recoger · Barrio y dirección' },
    cliente:     { nombre: 'Nombre del cliente', unico: true, rotulo: 'Cliente: ' },
    telefono:    { nombre: 'Teléfono del cliente', unico: true, rotulo: 'Tel: ' },
    domicilio:   { nombre: 'Valor del domicilio', unico: true, rotulo: 'Valor domicilio: ', ayuda: 'Solo en domicilios: lo que cuesta el envío' },
    mesero:      { nombre: 'Quién atendió', unico: true, rotulo: 'Atendió: ' },
    hora:        { nombre: 'Hora', unico: true, rotulo: 'Hora: ' },
    fecha:       { nombre: 'Fecha', unico: true, rotulo: 'Fecha: ' },
    numero_dia:  { nombre: 'Número del día', unico: true, ayuda: 'Pedido #12' },
    codigo:      { nombre: 'Código del pedido', unico: true, ayuda: 'Codigo #4821' },
    parte:       { nombre: 'Parte del pedido', unico: true, ayuda: 'Parte 1 de 2 · solo al partir por estación' },
    productos:   { nombre: 'Productos', unico: true, rotulo: 'Producto(s):', ayuda: 'El tamaño de cada renglón se ajusta abajo' },
    nota:        { nombre: 'Nota del pedido', unico: true, rotulo: 'Nota: ' },
    valor:       { nombre: 'Valor total', unico: true, rotulo: 'Valor: ' },
    texto:       { nombre: 'Texto libre', unico: false },
    linea:       { nombre: 'Línea', unico: false },
    espacio:     { nombre: 'Espacio', unico: false, estilo: false },
    qr:          { nombre: 'Código QR', unico: false, estilo: false, ayuda: 'Un enlace: tu Instagram, el menú o dónde dejar una reseña' },
    dato:        { nombre: 'Otro dato del pedido', unico: false, ayuda: 'Escoge el dato y la palabra que va antes' },
  };

  // Los datos del pedido que se pueden poner con el bloque «Otro dato del
  // pedido». La llave es la columna del pedido. Agregar uno aqui basta: la
  // plantilla nueva llega sola a las apps desde el panel.
  const CAMPOS = {
    medio_pago:           { nombre: 'Medio de pago', rotulo: 'Pago: ', como: 'medio' },
    pago_cliente:         { nombre: 'Con cuánto paga', rotulo: 'Paga con: ', como: 'pesos' },
    tipo_entrega:         { nombre: 'Tipo de entrega', rotulo: 'Entrega: ', como: 'entrega' },
    Barrio:               { nombre: 'Barrio', rotulo: 'Barrio: ' },
    Direccion:            { nombre: 'Dirección', rotulo: 'Dirección: ' },
    mesa:                 { nombre: 'Mesa', rotulo: 'Mesa: ' },
    subtotal:             { nombre: 'Subtotal', rotulo: 'Subtotal: ', como: 'pesos' },
    servicio:             { nombre: 'Servicio', rotulo: 'Servicio: ', como: 'pesos' },
    descuentos:           { nombre: 'Descuentos', rotulo: 'Descuentos: ', como: 'descuentos' },
    cupones:              { nombre: 'Cupones', rotulo: 'Cupones: ' },
    origen:               { nombre: 'Por dónde llegó', rotulo: 'Llegó por: ', como: 'origen' },
    cliente_documento:    { nombre: 'Documento del cliente', rotulo: 'Documento: ' },
    factura_electronica:  { nombre: 'Pidió factura electrónica', rotulo: 'Factura electrónica: ', como: 'si' },
    envio_ciudad:         { nombre: 'Ciudad de envío', rotulo: 'Ciudad: ' },
    envio_departamento:   { nombre: 'Departamento de envío', rotulo: 'Departamento: ' },
    envio_modalidad:      { nombre: 'Modalidad de envío', rotulo: 'Envío: ' },
    envio_transportadora: { nombre: 'Transportadora', rotulo: 'Transportadora: ' },
    envio_guia:           { nombre: 'Número de guía', rotulo: 'Guía: ' },
  };
  const NOMBRES = {
    medio: { efectivo: 'Efectivo', transferencia: 'Transferencia', datafono: 'Datáfono', tarjeta: 'Tarjeta' },
    entrega: { domicilio: 'Domicilio', recoger: 'Para recoger', mesa: 'En la mesa', envio: 'Envío' },
    origen: { whatsapp: 'WhatsApp', pos: 'Caja', reserva: 'Reserva', web: 'Página web', ia: 'IA conectada' },
  };

  /** El dato de un bloque «Otro dato del pedido» ya escrito para el papel, o '' si el pedido no lo trae. */
  function textoDeCampo(p, campo) {
    const v = p ? p[campo] : null;
    if (v == null || v === '') return '';
    const como = (CAMPOS[campo] || {}).como;
    if (como === 'pesos') { const n = Number(String(v).replace(/[$.\s]/g, '')); return Number.isFinite(n) && n > 0 ? fmtPesos(n) : String(v); }
    if (como === 'descuentos') {
      let d = v;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return ''; } }
      const t = (Array.isArray(d) ? d : []).reduce((a, x) => a + (Number(x && x.monto) || 0), 0);
      return t > 0 ? fmtPesos(t) : '';
    }
    if (como === 'si') return v === true || v === 'true' ? 'Sí' : '';
    if (NOMBRES[como]) { const k = String(v).toLowerCase(); return NOMBRES[como][k] || (k.charAt(0).toUpperCase() + k.slice(1)); }
    if (Array.isArray(v)) return v.filter((x) => x != null && x !== '').join(', ');
    if (typeof v === 'object') return '';
    return String(v);
  }

  // Opciones del papel entero. Los valores por defecto son los de siempre.
  const OPCIONES_FABRICA = { lineasFinal: 4, copias: 1 };
  function opcionesDe(o) {
    const n = (v, min, max, def) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : def; };
    return { lineasFinal: n(o && o.lineasFinal, 0, 10, 4), copias: n(o && o.copias, 1, 3, 1) };
  }

  const CUERPO = {
    productos:     'Productos',
    modificadores: 'Opciones y notas',
    estacion:      'Nombre de la estación',
  };

  const TAMANOS = [0, 1, 2];               // normal, alto doble, alto+ancho doble
  const ALINEACIONES = ['izq', 'centro', 'der'];

  // ---------- utilidades ----------
  const clonar = (o) => JSON.parse(JSON.stringify(o));
  const estiloDe = (e, sobre) => ({
    size: TAMANOS.includes(Number(e && e.size)) ? Number(e.size) : 0,
    bold: !!(e && e.bold),
    underline: !!(e && e.underline),
    mayus: !!(e && e.mayus),
    ...(sobre || {}),
  });
  let semilla = 0;
  const idNuevo = (tipo) => `${tipo}-${Date.now().toString(36)}${(semilla++).toString(36)}`;

  // Estilos de fabrica: los mismos que traia la app antes de las plantillas.
  const ESTILOS_FABRICA = {
    titulo:        { size: 2, bold: true,  underline: false },
    encabezado:    { size: 0, bold: false, underline: false },
    productos:     { size: 1, bold: false, underline: false },
    estacion:      { size: 1, bold: true,  underline: false },
    modificadores: { size: 0, bold: true,  underline: false },
    total:         { size: 1, bold: true,  underline: false },
  };

  /**
   * Diseno por defecto. Reproduce el ticket que imprimia la app antes de
   * existir las plantillas, tomando los estilos y las casillas que cada
   * restaurante ya habia ajustado: al actualizar, nadie ve cambiar su papel
   * sin haberlo pedido.
   *
   * Las diferencias son arreglos: la ubicacion dice "Mesa 5" y no
   * "Restaurante - Mesa 5", y el telefono ya no sale rotulado "Cliente:".
   */
  function porDefecto(tipo, previo) {
    const p = previo || {};
    const est = { ...clonar(ESTILOS_FABRICA), ...(p.estilos || {}) };
    for (const k of Object.keys(ESTILOS_FABRICA)) est[k] = estiloDe({ ...ESTILOS_FABRICA[k], ...(est[k] || {}) });
    const logoActivo = p.logoActivo !== false;
    const esCocina = tipo === 'comanda';

    const t = est.titulo, e = est.encabezado;
    const b = (tipo_, extra) => ({ id: tipo_, tipo: tipo_, visible: true, align: 'izq', rotulo: true, ...estiloDe(e), ...(extra || {}) });

    return {
      version: VERSION,
      bloques: [
        b('logo', { visible: logoActivo && (!esCocina || p.logoCocina !== false), align: 'centro' }),
        { id: idNuevo('linea'), tipo: 'linea', visible: true, caracter: '=', ...estiloDe(t), align: 'izq' },
        b('restaurante', { ...estiloDe(t), align: 'centro' }),
        b('etiqueta', { ...estiloDe(t), align: 'centro' }),
        { id: idNuevo('linea'), tipo: 'linea', visible: true, caracter: '-', ...estiloDe(e), align: 'izq' },
        b('numero_dia'),
        b('codigo'),
        b('parte'),
        { id: idNuevo('linea'), tipo: 'linea', visible: true, caracter: '-', ...estiloDe(e), align: 'izq' },
        b('productos'),
        { id: idNuevo('espacio'), tipo: 'espacio', visible: true },
        b('nota'),
        b('ubicacion'),
        b('cliente'),
        b('telefono'),
        b('domicilio', { visible: !esCocina || p.precioCocina !== false }),
        b('mesero', { visible: false }),
        { id: idNuevo('linea'), tipo: 'linea', visible: true, caracter: '-', ...estiloDe(e), align: 'izq' },
        b('valor', { ...estiloDe(est.total), visible: !esCocina || p.precioCocina !== false }),
        b('fecha'),
        b('hora', { rotulo: false }),
      ],
      cuerpo: {
        productos: estiloDe(est.productos),
        modificadores: estiloDe(est.modificadores),
        estacion: estiloDe(est.estacion),
      },
      opciones: { ...OPCIONES_FABRICA },
    };
  }

  /**
   * Deja una plantilla en forma valida, venga de donde venga (config vieja,
   * la ventana de diseno, una version futura). Los bloques unicos que
   * falten se agregan ocultos al final: asi un dato nuevo aparece en la
   * ventana de diseno sin cambiar el papel de nadie.
   */
  function normalizar(pl, tipo) {
    const base = porDefecto(tipo);
    if (!pl || !Array.isArray(pl.bloques)) return base;

    const vistos = new Set();
    const bloques = [];
    for (const crudo of pl.bloques) {
      if (!crudo || !TIPOS[crudo.tipo]) continue;
      const def = TIPOS[crudo.tipo];
      const id = def.unico ? crudo.tipo : (crudo.id || idNuevo(crudo.tipo));
      if (vistos.has(id)) continue;
      vistos.add(id);
      const bl = {
        id, tipo: crudo.tipo,
        visible: crudo.visible !== false,
        ...estiloDe(crudo),
        align: ALINEACIONES.includes(crudo.align) ? crudo.align : 'izq',
        rotulo: crudo.rotulo !== false,
      };
      if (crudo.tipo === 'texto') bl.texto = String(crudo.texto || '').slice(0, 200);
      if (crudo.tipo === 'qr') bl.texto = String(crudo.texto || '').trim().slice(0, 300);
      if (crudo.tipo === 'linea') bl.caracter = crudo.caracter === '=' ? '=' : '-';
      if (crudo.tipo === 'dato') {
        bl.campo = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(String(crudo.campo || '')) ? String(crudo.campo) : 'medio_pago';
        bl.texto = String(crudo.texto == null ? '' : crudo.texto).slice(0, 40);
      }
      bloques.push(bl);
    }
    // El valor del domicilio lo imprimia la app antes del diseno: a un diseno
    // guardado sin el se le pone visible donde iba (despues del telefono), y
    // sale o no igual que el valor total.
    if (!vistos.has('domicilio')) {
      vistos.add('domicilio');
      const total = bloques.find((x) => x.tipo === 'valor');
      const nuevo = { ...base.bloques.find((x) => x.tipo === 'domicilio'), visible: total ? total.visible : true };
      let i = -1;
      for (const t of ['telefono', 'cliente', 'ubicacion']) { i = bloques.findIndex((x) => x.tipo === t); if (i >= 0) break; }
      if (i < 0) i = bloques.findIndex((x) => x.tipo === 'valor') - 1;
      bloques.splice(i >= -1 ? i + 1 : bloques.length, 0, nuevo);
    }
    for (const bl of base.bloques) {
      if (TIPOS[bl.tipo].unico && !vistos.has(bl.tipo)) bloques.push({ ...bl, visible: false });
    }

    const cuerpo = {};
    for (const k of Object.keys(CUERPO)) cuerpo[k] = estiloDe((pl.cuerpo || {})[k] || base.cuerpo[k]);
    return { version: VERSION, bloques, cuerpo, opciones: opcionesDe(pl.opciones) };
  }

  function bloqueNuevo(tipo) {
    if (!TIPOS[tipo] || TIPOS[tipo].unico) return null;
    const bl = { id: idNuevo(tipo), tipo, visible: true, size: 0, bold: false, underline: false, align: 'izq', rotulo: true };
    if (tipo === 'texto') { bl.texto = ''; bl.align = 'centro'; }
    if (tipo === 'linea') bl.caracter = '-';
    if (tipo === 'qr') { bl.texto = ''; bl.align = 'centro'; bl.size = 1; }
    if (tipo === 'dato') { bl.campo = 'medio_pago'; bl.texto = ''; }
    return bl;
  }

  // ---------- formatos ----------
  function fmtPesos(v) {
    const n = Math.round(Number(v) || 0);
    return '$' + new Intl.NumberFormat('es-CO').format(n);
  }
  function fechaLarga(ts) {
    const d = new Date(ts || Date.now());
    if (isNaN(d)) return '';
    return new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' }).format(d).toLowerCase();
  }
  function horaCorta(ts) {
    const d = new Date(ts || Date.now());
    if (isNaN(d)) return '';
    return new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Bogota' })
      .format(d).replace(/\./g, '').replace(/\s+([ap])\s*m/i, ' $1m').replace(/ /g, ' ').toLowerCase();
  }
  function esNotaUtil(nota) {
    if (!nota) return false;
    const n = String(nota).trim().toLowerCase();
    return n !== '' && n !== 'ninguna' && n !== 'sin nota' && n !== 'n/a';
  }

  // La cuenta trae los renglones de dinero que arma la base al pedirla o al
  // cobrarla; la comanda, no. El texto guardado ya dice que papel es.
  function esCuenta(texto) {
    return /(^|\n)\s*(Consumo|Pago:|Servicio|Domicilio)\b/.test(String(texto || ''));
  }
  function tipoDe(p) {
    if (p && p._tipo) return p._tipo;
    if (p && (p._aviso || p._adicion)) return 'comanda';
    return esCuenta(p && p.pedido) ? 'cuenta' : 'comanda';
  }

  /** "Mesa 5", "Para recoger" o "Centro - Cl 72 #27-68". */
  function ubicacionDe(p, conRotulo) {
    const sinReg = (x) => x && x !== 'Sin registro';
    const tipo = p.tipo_entrega
      || (p.Barrio === 'Restaurante' ? 'mesa' : p.Barrio === 'Recoger' ? 'recoger' : (p.Barrio || p.Direccion) ? 'domicilio' : '');
    if (tipo === 'mesa') {
      const m = p.mesa || String(p.Direccion || '').replace(/^\s*mesa\s*/i, '');
      return m ? 'Mesa ' + m : '';
    }
    if (tipo === 'recoger') return 'Para recoger';
    const txt = [p.Barrio, p.Direccion].filter(sinReg).join(' - ');
    return txt ? (conRotulo ? 'Domicilio: ' : '') + txt : '';
  }

  /**
   * Lo que cuesta el domicilio: el total menos los productos y el servicio,
   * sumando los descuentos (el subtotal es antes de descuentos). 0 si no es
   * domicilio o si el pedido no trae el subtotal.
   */
  function costoDomicilio(p) {
    const tipo = p.tipo_entrega || ((p.Barrio && p.Barrio !== 'Restaurante' && p.Barrio !== 'Recoger') ? 'domicilio' : '');
    if (tipo !== 'domicilio') return 0;
    if (p.subtotal == null || p.subtotal === '' || !Number.isFinite(Number(p.subtotal))) {
      const m = Number(p.domicilio_manual);
      return Number.isFinite(m) && m > 0 ? Math.round(m) : 0;
    }
    let desc = p.descuentos;
    if (typeof desc === 'string') { try { desc = JSON.parse(desc); } catch (e) { desc = []; } }
    const descuentos = (Array.isArray(desc) ? desc : []).reduce((t, d) => t + (Number(d && d.monto) || 0), 0);
    const v = Number(p.valor) - Number(p.subtotal) - (Number(p.servicio) || 0) + descuentos;
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  }

  // El telefono del cliente. "Mostrador" o un id de WhatsApp ("CO.2751...")
  // no lo son. Dos celulares escritos pegados en el POS ("3127340092
  // 3142381361" queda como 20 digitos) salen separados; cualquier otro
  // numero raro sale tal cual: mejor raro que perdido.
  function telefonoDe(p) {
    const s = String(p.numero || '').trim();
    if (!s || /^[A-Za-z]{2}\.\d/.test(s)) return '';
    const n = s.replace(/[\s-]/g, '');
    if (/^\+?\d{7,15}$/.test(n)) return n;
    const d = s.replace(/\D/g, '');
    if (d.length > 15 && d.length % 10 === 0) return d.match(/\d{10}/g).join(' / ');
    return d.length >= 7 ? s : '';
  }

  // Traduce los simbolos del resumen de la base a algo imprimible y dice de
  // que tipo es cada renglon.
  function clasificarLinea(l) {
    const t = String(l);
    if (/✂/.test(t)) return { tipo: 'tijera', texto: t.replace(/✂/g, '*').trim() };
    if (/^\s*[-=]{3,}\s*$/.test(t)) return { tipo: 'sep', texto: t.trim() };
    if (/✏/.test(t)) return { tipo: 'nota', texto: '  * ' + t.replace(/[✏️]/g, '').trim() };
    if (/^\s*[•·*+]/.test(t)) return { tipo: 'mod', texto: '  + ' + t.replace(/^[\s•·*+]+/, '').trim() };
    return { tipo: 'prod', texto: t.trim() };
  }

  // Renglon de dinero de la cuenta: "Consumo        $33,000". Se separa el
  // monto para alinearlo al borde derecho del papel que toque (58 u 80).
  const RE_MONTO = /^(.*\S)\s{2,}(-?\$[\d.,]+)\s*$/;

  // ---------- 1. armar: pedido + plantilla -> renglones ----------
  /**
   * ctx: { tipo, restauranteNombre, numeroDia, extra:{parte,total} }
   * Devuelve [{k:'logo'} | {k:'blanco'} | {k:'regla', ch, ...estilo}
   *           | {k:'txt', t, der?, ...estilo, align}]
   */
  function armar(p, pl, ctx) {
    const c = ctx || {};
    const out = [];
    // b = id del bloque: la vista previa lo usa para resaltar y para abrir
    // el bloque al tocar su renglon. La impresora lo ignora.
    const txt = (t, bl, extra) => { if (t != null && String(t).trim() !== '') out.push({ k: 'txt', b: bl.id, t: String(t), size: bl.size, bold: bl.bold, underline: bl.underline, mayus: !!bl.mayus, align: bl.align, ...(extra || {}) }); };
    const conRotulo = (bl, rot, valor) => (bl.rotulo ? rot : '') + valor;
    const aviso = !!p._aviso;

    for (const bl of pl.bloques) {
      if (!bl.visible) continue;
      switch (bl.tipo) {
        case 'logo': out.push({ k: 'logo', b: bl.id }); break;
        case 'espacio': out.push({ k: 'blanco', b: bl.id }); break;
        case 'linea': out.push({ k: 'regla', b: bl.id, ch: bl.caracter || '-', size: bl.size, bold: bl.bold, underline: false }); break;
        case 'texto': {
          for (const l of String(bl.texto || '').split('\n')) txt(l, bl);
          break;
        }
        case 'restaurante': txt(c.restauranteNombre || 'PEDIDO', bl); break;
        case 'etiqueta':
          // Compactos: en grande, el rollo de 58 mm solo tiene 16 columnas y
          // la version con letras separadas se partia en dos renglones.
          if (p._adicion) txt('** ADICION **', bl);
          else if (p._reserva) txt('** RESERVA **', bl);
          else if (aviso) txt('** AVISO **', bl);
          break;
        case 'numero_dia': if (c.numeroDia && !aviso) txt('Pedido #' + c.numeroDia, bl); break;
        case 'codigo': if (!aviso && Number.isFinite(Number(p.id))) txt('Codigo #' + p.id, bl); break;
        case 'parte': if (c.extra && c.extra.total > 1) txt(`Parte ${c.extra.parte} de ${c.extra.total}`, bl); break;
        case 'ubicacion': if (!aviso) txt(ubicacionDe(p, bl.rotulo), bl); break;
        case 'cliente': if (p.cliente) txt(conRotulo(bl, 'Cliente: ', p.cliente), bl); break;
        case 'telefono': { const t = telefonoDe(p); if (t) txt(conRotulo(bl, 'Tel: ', t), bl); break; }
        case 'mesero': if (p.atendido_por) txt(conRotulo(bl, 'Atendió: ', p.atendido_por), bl); break;
        case 'nota': if (esNotaUtil(p.nota)) txt(conRotulo(bl, 'Nota: ', p.nota), bl); break;
        case 'fecha': txt(conRotulo(bl, 'Fecha: ', fechaLarga(p.created_at)), bl); break;
        case 'hora': txt(conRotulo(bl, 'Hora: ', horaCorta(p.created_at)), bl); break;
        case 'domicilio': {
          // La cuenta ya trae su renglon de domicilio entre los de dinero.
          if (aviso || c.tipo === 'cuenta') break;
          const v = costoDomicilio(p);
          if (!v) break;
          if (bl.rotulo) txt('Valor domicilio:', bl, { der: fmtPesos(v) });
          else txt(fmtPesos(v), bl);
          break;
        }
        case 'valor': {
          if (aviso) break;
          const rot = c.tipo === 'cuenta' ? 'TOTAL' : 'Valor';
          if (bl.rotulo) txt(rot + ':', bl, { der: fmtPesos(p.valor) });
          else txt(fmtPesos(p.valor), bl);
          break;
        }
        case 'productos': cuerpo(p, bl, pl.cuerpo, c, out); break;
        case 'qr': if (bl.texto) out.push({ k: 'qr', b: bl.id, t: bl.texto, size: bl.size, align: bl.align }); break;
        case 'dato': {
          if (aviso) break;
          const v = textoDeCampo(p, bl.campo);
          // La palabra de antes: la que escribio el negocio o, si la dejo vacia, la de ese dato.
          const rot = String(bl.texto || '').trim() ? String(bl.texto).trim() + ' ' : ((CAMPOS[bl.campo] || {}).rotulo || '');
          if (v) txt(conRotulo(bl, rot, v), bl);
          break;
        }
        default: break;
      }
    }
    out.push({ k: 'fin', lineas: opcionesDe(pl.opciones).lineasFinal });
    return out;
  }

  function cuerpo(p, bl, est, c, out) {
    const texto = String(p.pedido || '').replace(/\r/g, '');
    const conEstaciones = /^\s*={3,}\s*$/m.test(texto);
    if (bl.rotulo && !conEstaciones && !p._aviso) {
      out.push({ k: 'txt', b: bl.id, t: p._adicion ? 'AGREGAR:' : 'Producto(s):', size: bl.size, bold: bl.bold, underline: bl.underline, mayus: !!bl.mayus, align: bl.align });
    }
    const st = (k, extra) => ({ b: bl.id, size: est[k].size, bold: est[k].bold, underline: est[k].underline, mayus: !!est[k].mayus, align: 'izq', ...(extra || {}) });

    const lineas = texto.split('\n');
    const esIgual = (l) => /^\s*={3,}\s*$/.test(l);

    // Cabecera de estacion: la base trae, entre dos lineas de "=", el nombre
    // ("COCINA · Mesa 5 · Laura") y la hora. Aqui solo queda el nombre: la
    // mesa, el cliente y la hora ya salen donde la plantilla diga.
    //
    // Solo cuenta como cabecera si hay PAREJA de "=" con un bloque corto en
    // medio, y nunca en un aviso. Antes bastaba una linea de "=": el cierre
    // de caja trae una suelta, la app creia que empezaba una cabecera que
    // nunca terminaba, y se comia todo el resto del papel.
    const cabecera = new Array(lineas.length).fill(false);   // linea dentro de cabecera
    const marca = new Array(lineas.length).fill(false);      // la "=" que abre o cierra
    if (!p._aviso) {
      for (let i = 0; i < lineas.length; i++) {
        if (!esIgual(lineas[i])) continue;
        let j = i + 1;
        while (j < lineas.length && j - i <= 4 && !esIgual(lineas[j])) j++;
        if (j < lineas.length && j - i <= 4 && esIgual(lineas[j]) && j - i > 1) {
          marca[i] = marca[j] = true;
          for (let k = i + 1; k < j; k++) cabecera[k] = true;
          i = j;
        }
      }
    }

    let nombreVisto = false;
    for (let idx = 0; idx < lineas.length; idx++) {
      const cruda = lineas[idx];
      if (marca[idx]) {
        out.push({ k: 'regla', ch: '=', ...st('estacion') });
        nombreVisto = false;
        continue;
      }
      if (cabecera[idx]) {
        if (nombreVisto || !cruda.trim()) continue;
        nombreVisto = true;
        out.push({ k: 'txt', t: cruda.split(/\s+·\s+/)[0].trim(), ...st('estacion', { align: 'centro' }) });
        continue;
      }
      if (!cruda.trim()) { out.push({ k: 'blanco', b: bl.id }); continue; }
      // En la cuenta de domicilio la base pone "Cliente: X" de primero; el
      // nombre ya lo maneja su propio bloque.
      if (c.tipo === 'cuenta' && /^\s*Cliente:/.test(cruda)) continue;

      const { tipo, texto: t } = clasificarLinea(cruda);
      if (tipo === 'sep') { out.push({ k: 'regla', ch: t[0] === '=' ? '=' : '-', ...st('productos', { size: 0, bold: false }) }); continue; }
      if (tipo === 'tijera') { out.push({ k: 'txt', t, ...st('productos', { size: 0, bold: false, align: 'centro' }) }); continue; }
      const clave = tipo === 'mod' || tipo === 'nota' ? 'modificadores' : 'productos';
      const m = t.match(RE_MONTO);
      if (m) out.push({ k: 'txt', t: m[1], der: m[2], ...st(clave) });
      else out.push({ k: 'txt', t, ...st(clave) });
    }
  }

  // ---------- 2. lineasDe: renglon -> texto cortado y alineado ----------
  // ESC/POS solo imprime ASCII: se quitan tildes y simbolos. La vista previa
  // pasa por aqui tambien, para que muestre lo mismo que sale.
  function limpia(s) {
    return String(s)
      .replace(/•/g, '+').replace(/·/g, '-')
      .replace(/[✏✂]/g, '*').replace(/[–—]/g, '-')
      .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
      .replace(/ /g, ' ')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\x00-\x7F]/g, '');
  }

  function envolver(s, w) {
    const out = [];
    for (const para of String(s).split('\n')) {
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        if (word.length > w) {                     // palabra mas larga que el papel
          if (cur) { out.push(cur); cur = ''; }
          for (let i = 0; i < word.length; i += w) out.push(word.slice(i, i + w));
          cur = out.pop();
          continue;
        }
        if ((cur ? cur + ' ' + word : word).length > w) { out.push(cur); cur = word; }
        else cur = cur ? cur + ' ' + word : word;
      }
      out.push(cur);
    }
    return out.length ? out : [''];
  }

  const colsPorAncho = (mm) => (Number(mm) === 58 ? 32 : 48);
  const anchoDe = (size, cols) => (size >= 2 ? Math.floor(cols / 2) : cols);

  function alinear(l, w, a) {
    if (a === 'centro') { const s = l.trim(); return ' '.repeat(Math.max(0, Math.floor((w - s.length) / 2))) + s; }
    if (a === 'der') { const s = l.trim(); return ' '.repeat(Math.max(0, w - s.length)) + s; }
    return l;
  }

  function lineasDe(r, cols) {
    const w = anchoDe(r.size, cols);
    if (r.k === 'regla') return [r.ch.repeat(w)];
    if (r.k === 'qr' || r.k === 'fin') return [];
    const t = limpia(r.mayus ? String(r.t || '').toUpperCase() : (r.t || ''));
    if (r.der != null) {
      const d = limpia(r.der);
      if (t.trimEnd().length + 1 + d.length <= w) {
        const izq = t.trimEnd();
        return [izq + ' '.repeat(w - izq.length - d.length) + d];
      }
      const filas = envolver(t, w);
      filas.push(' '.repeat(Math.max(0, w - d.length)) + d);
      return filas;
    }
    // Si cabe, va tal cual: conserva las columnas que arma la base.
    if (t.length <= w) return [alinear(t, w, r.align)];
    const sangria = (t.match(/^ +/) || [''])[0];
    return envolver(t.slice(sangria.length), Math.max(w - sangria.length - 2, 8))
      .map((l, k) => alinear((k === 0 ? sangria : sangria + '  ') + l, w, r.align));
  }

  // ---------- 3. pintor HTML (vista previa y modo documento) ----------
  const escHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /**
   * opts: { anchoMM, logoUrl, logoEscala }
   * Cada renglon impreso es un <div>: el corte ya lo hizo lineasDe, asi que
   * el navegador no decide nada. El tamano 1 de la termica es alto doble con
   * ancho normal; se imita estirando en vertical.
   */
  function paginaHTML(renglones, opts) {
    const o = opts || {};
    const cols = colsPorAncho(o.anchoMM);
    let html = '';
    for (const r of renglones) {
      const db = r.b ? ` data-b="${escHtml(r.b)}"` : '';
      if (r.k === 'logo') {
        if (o.logoUrl) html += `<div class="logo"${db}><img src="${escHtml(o.logoUrl)}" style="width:${Math.round((o.logoEscala || 0.6) * 100)}%"></div>`;
        else if (o.marcarLogo) html += `<div class="logo sin"${db}>[ tu logo ]</div>`;
        continue;
      }
      if (r.k === 'blanco') { html += `<div class="l"${db}>&nbsp;</div>`; continue; }
      if (r.k === 'fin') continue;
      if (r.k === 'qr') {
        const lado = [72, 104, 136][r.size || 0] || 104;
        const qr = o.qrSvg ? o.qrSvg(r.t, lado) : `<div class="qr-caja" style="width:${lado}px;height:${lado}px">QR</div>`;
        html += `<div class="qr ${r.align || 'centro'}"${db}>${qr}<div class="qr-txt">${escHtml(limpia(r.t))}</div></div>`;
        continue;
      }
      const cls = `l s${r.size || 0}${r.bold ? ' b' : ''}${r.underline ? ' u' : ''}`;
      for (const l of lineasDe(r, cols)) html += `<div class="${cls}"${db}><span>${escHtml(l) || '&nbsp;'}</span></div>`;
    }
    return `<section class="pag">${html}</section>`;
  }

  /** CSS del papel. fontPx decide la escala: el ancho siempre es de cols caracteres. */
  function estilosPapel(anchoMM, fontPx) {
    const cols = colsPorAncho(anchoMM);
    const fs = fontPx || 13;
    return `
      .pag { width:${cols}ch; font:${fs}px/1.3 'Courier New',Courier,monospace; color:#000; }
      .l { white-space:pre; height:1.3em; overflow:visible; }
      .s1 { height:2.6em; }
      .s1 > span { display:inline-block; transform:scaleY(2); transform-origin:0 0; }
      .s2 { font-size:${fs * 2}px; height:1.3em; }
      .b { font-weight:700; }
      .u > span { text-decoration:underline; }
      .logo { text-align:center; margin:2px 0 6px; }
      .logo img { max-width:100%; filter:grayscale(1) contrast(1.4); }
      .logo.sin { color:#9ca3af; font-size:${fs}px; padding:10px 0; border:1px dashed #d1d5db; }
      .qr { margin:4px 0; display:flex; flex-direction:column; align-items:center; }
      .qr.izq { align-items:flex-start; } .qr.der { align-items:flex-end; }
      .qr-caja { display:flex; align-items:center; justify-content:center; border:3px double #000; font-weight:700; }
      .qr-txt { font-size:${Math.round(fs * 0.75)}px; color:#555; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }`;
  }

  // ---------- muestras para la vista previa y la prueba ----------
  // Mismo formato que arma la base (to_char 'FM999,999,999'), con coma.
  const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
  const lpad = (s, n) => (' '.repeat(n) + s).slice(-n);
  const pesosBD = (n) => '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fila = (izq, monto) => pad(izq, 21) + lpad(pesosBD(monto), 11);

  function muestra(tipo, entrega) {
    const ent = entrega || 'mesa';
    const ahora = new Date().toISOString();
    const base = {
      id: 4821, created_at: ahora, numero: '573001234567',
      cliente: 'Laura Gomez', atendido_por: 'Andres',
      tipo_entrega: ent, mesa: ent === 'mesa' ? '5' : null,
      Barrio: ent === 'mesa' ? 'Restaurante' : ent === 'recoger' ? 'Recoger' : 'Palermo',
      Direccion: ent === 'mesa' ? 'Mesa 5' : ent === 'recoger' ? 'Recoge en local' : 'Cl 72 #27-68',
      nota: 'Sin hielo en las limonadas',
      medio_pago: 'efectivo', pago_cliente: '100000', origen: 'whatsapp', cliente_documento: '1036123456',
      _tipo: tipo, _numeroDia: 12,
    };

    if (tipo === 'comanda') {
      const enc = ent === 'mesa' ? 'Mesa 5' : ent === 'recoger' ? 'Para recoger' : 'Domicilio · Palermo';
      return {
        ...base, valor: ent === 'domicilio' ? 95000 : 90000, subtotal: 90000,
        pedido: [
          '================================',
          `COCINA  ·  ${enc} · Laura Gomez`,
          '07:45 pm',
          '================================',
          '-Hamburguesa doble: 2',
          '   • Queso extra x2',
          '   • Sin cebolla',
          '   ✏️ Bien cocida',
          '-Papas grandes: 1',
          '-Limonada de coco: 2',
        ].join('\n'),
      };
    }

    const consumo = 90000;
    const servicio = ent === 'mesa' ? 9000 : 0;
    const domicilio = ent === 'domicilio' ? 5000 : 0;
    const lineas = [];
    if (ent === 'domicilio') lineas.push('Cliente: Laura Gomez');
    lineas.push(
      fila('2 Hamburguesa doble', 56000),
      fila('  + Queso extra x2', 6000),
      fila('1 Papas grandes', 12000),
      fila('2 Limonada de coco', 16000),
      '-'.repeat(32),
      fila('Consumo', consumo),
    );
    if (servicio) lineas.push(fila('Servicio', servicio));
    if (domicilio) lineas.push(fila('Domicilio', domicilio));
    lineas.push('Pago: Efectivo');
    return { ...base, valor: consumo + servicio + domicilio, pedido: lineas.join('\n') };
  }

  // ---------- pintor ESC/POS ----------
  // Los renglones ya vienen cortados y alineados por lineasDe: aqui solo se
  // traducen a comandos de la impresora. Devuelve los bytes como numeros
  // (el PC los pasa a Buffer; Android los manda por Bluetooth).
  //  logo: los bytes del logo ya en ESC/POS, o null
  function escpos(renglones, cols, logo) {
    const ESC = 0x1B, GS = 0x1D;
    const out = [];
    const cmd = (a) => { for (let i = 0; i < a.length; i++) out.push(a[i]); };
    const crudo = (s) => { const t = limpia(s); for (let i = 0; i < t.length; i++) out.push(t.charCodeAt(i)); };
    const nl = (n = 1) => { for (let i = 0; i < n; i++) out.push(0x0A); };
    const aplicar = (s) => {
      // Tamaño con los dos comandos: muchas impresoras Bluetooth baratas solo entienden ESC ! (el de la app de siempre).
      cmd([ESC, 0x21, (s.size >= 2 ? 0x30 : s.size === 1 ? 0x10 : 0x00) | (s.bold ? 0x08 : 0) | (s.underline ? 0x80 : 0)]);
      cmd([GS, 0x21, s.size >= 2 ? 0x11 : s.size === 1 ? 0x01 : 0x00]); // tamano
      cmd([ESC, 0x45, s.bold ? 1 : 0]);                                  // negrita
      cmd([ESC, 0x2D, s.underline ? 1 : 0]);                             // subrayado
    };
    const reset = () => { cmd([ESC, 0x21, 0x00]); cmd([GS, 0x21, 0x00]); cmd([ESC, 0x45, 0]); cmd([ESC, 0x2D, 0]); cmd([ESC, 0x61, 0]); };

    const qr = (r) => {
      const datos = []; const t = limpia(r.t); for (let i = 0; i < t.length; i++) datos.push(t.charCodeAt(i));
      const n = datos.length + 3;
      cmd([ESC, 0x61, r.align === 'izq' ? 0 : r.align === 'der' ? 2 : 1]);
      cmd([GS, 0x28, 0x6B, 4, 0, 0x31, 0x41, 0x32, 0x00]);                     // modelo 2
      cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x43, [4, 6, 8][r.size || 0] || 6]);    // tamaño del punto
      cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x45, 0x31]);                           // corrección M
      cmd([GS, 0x28, 0x6B, n & 0xFF, (n >> 8) & 0xFF, 0x31, 0x50, 0x30]); cmd(datos);
      cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x51, 0x30]);                           // imprimir
      cmd([ESC, 0x61, 0x00]);
      nl();
    };
    let final = 4;

    cmd([ESC, 0x40]); // init
    for (const r of renglones) {
      if (r.k === 'fin') { final = Math.max(0, Math.min(10, Number(r.lineas) || 0)); continue; }
      if (r.k === 'qr') { if (r.t) qr(r); continue; }
      if (r.k === 'logo') {
        if (!logo || !logo.length) continue;   // sin logo descargado, no deja hueco
        cmd([ESC, 0x61, 0x01]);
        cmd(logo);
        cmd([ESC, 0x61, 0x00]);
        nl();
        continue;
      }
      if (r.k === 'blanco') { nl(); continue; }
      aplicar(r);
      for (const l of lineasDe(r, cols)) { crudo(l); nl(); }
      reset();
    }
    nl(final);
    cmd([GS, 0x56, 0x01]); // corte
    return out;
  }

  // ---------- todos los papeles de un pedido ----------

  /** El texto del pedido partido donde la base marca un cambio de estación (una línea con ✂). */
  function partirPorEstacion(texto) {
    const bloques = [];
    let actual = [];
    for (const l of String(texto || '').replace(/\r/g, '').split('\n')) {
      if (/\u2702/.test(l)) { bloques.push(actual.join('\n')); actual = []; }
      else actual.push(l);
    }
    bloques.push(actual.join('\n'));
    return bloques.map((b) => b.trim()).filter(Boolean);
  }

  /**
   * Cada papel que sale de un pedido, ya armado (renglones): uno por estación si se parte, y cada uno las veces
   * que digan las copias. Lo usan el PC, el celular y el panel, para que salgan igual en todos.
   */
  function papeles(pedido, pl, ctx, partir) {
    const bloques = partir ? partirPorEstacion(pedido.pedido) : [];
    const varias = bloques.length > 1;
    const partes = varias ? bloques : [pedido.pedido];
    const copias = (pl.opciones && pl.opciones.copias) || 1;
    const out = [];
    for (let n = 0; n < copias * partes.length; n++) {
      const i = n % partes.length;
      const extra = varias ? { parte: i + 1, total: partes.length } : null;
      out.push(armar(Object.assign({}, pedido, { pedido: partes[i] }), pl, Object.assign({}, ctx, { extra })));
    }
    return out;
  }

  const api = {
    VERSION, MOTOR, TIPOS, CAMPOS, CUERPO, ESTILOS_FABRICA, OPCIONES_FABRICA,
    porDefecto, normalizar, bloqueNuevo, opcionesDe,
    armar, lineasDe, paginaHTML, estilosPapel, colsPorAncho,
    tipoDe, esCuenta, esNotaUtil, costoDomicilio, textoDeCampo, fmtPesos, fechaLarga, horaCorta, limpia, muestra, escpos,
    partirPorEstacion, papeles,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Plantilla = api;
})(typeof window !== 'undefined' ? window : globalThis);
