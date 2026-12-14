// =====================================================================
//  Impresion RAW (ESC/POS) directa a una impresora de Windows.
//  Usa koffi para llamar a winspool.drv (la API de impresion de Windows)
//  desde el mismo proceso: sin lanzar powershell.exe, sin compilar nada.
//  Mas rapido y sin el comportamiento que disparaba al antivirus.
// =====================================================================

let winspool = null;
let initError = null;
let OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter, EndPagePrinter, EndDocPrinter, ClosePrinter;

try {
  const koffi = require('koffi');
  winspool = koffi.load('winspool.drv');

  // struct DOC_INFO_1W { LPWSTR pDocName; LPWSTR pOutputFile; LPWSTR pDatatype; }
  koffi.struct('DOC_INFO_1W', { pDocName: 'str16', pOutputFile: 'str16', pDatatype: 'str16' });

  // En x64 Windows hay una sola convencion de llamada, no hace falta declararla.
  OpenPrinterW     = winspool.func('bool OpenPrinterW(str16 pPrinterName, _Out_ void **phPrinter, void *pDefault)');
  StartDocPrinterW = winspool.func('int32 StartDocPrinterW(void *hPrinter, uint32 Level, DOC_INFO_1W *pDocInfo)');
  StartPagePrinter = winspool.func('bool StartPagePrinter(void *hPrinter)');
  WritePrinter     = winspool.func('bool WritePrinter(void *hPrinter, void *pBuf, uint32 cbBuf, _Out_ uint32 *pcWritten)');
  EndPagePrinter   = winspool.func('bool EndPagePrinter(void *hPrinter)');
  EndDocPrinter    = winspool.func('bool EndDocPrinter(void *hPrinter)');
  ClosePrinter     = winspool.func('bool ClosePrinter(void *hPrinter)');
} catch (e) {
  initError = e; // solo pasaria fuera de Windows (p.ej. en un dev en Mac/Linux)
}

/**
 * Envia bytes crudos (ESC/POS) a la impresora indicada por su nombre de Windows.
 * Sincrono y rapido (unos milisegundos). Lanza Error con mensaje claro si algo falla.
 */
function printRaw(printerName, buffer) {
  if (!winspool) throw new Error('Impresion no disponible en este sistema: ' + (initError ? initError.message : 'winspool no cargo'));
  if (!printerName) throw new Error('No hay impresora seleccionada');
  if (!buffer || !buffer.length) throw new Error('Ticket vacio');

  const hp = [null];
  if (!OpenPrinterW(printerName, hp, null) || !hp[0]) {
    throw new Error(`No se pudo abrir la impresora "${printerName}". Revisa que el nombre sea exacto y que esté encendida.`);
  }
  const handle = hp[0];
  try {
    const job = StartDocPrinterW(handle, 1, { pDocName: 'Ticket IA Nativa', pOutputFile: null, pDatatype: 'RAW' });
    if (!job) throw new Error('No se pudo iniciar el documento de impresion');
    if (!StartPagePrinter(handle)) throw new Error('No se pudo iniciar la pagina de impresion');

    const written = [0];
    const ok = WritePrinter(handle, buffer, buffer.length, written);

    EndPagePrinter(handle);
    EndDocPrinter(handle);
    if (!ok) throw new Error('No se pudieron escribir los datos a la impresora');
    return written[0];
  } finally {
    ClosePrinter(handle);
  }
}

module.exports = { printRaw, disponible: () => !!winspool };
