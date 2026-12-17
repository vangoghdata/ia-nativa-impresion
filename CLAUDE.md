# IA Nativa (app de Windows)

App de escritorio (Electron) que imprime los pedidos de un negocio en una impresora USB. El dueño la instala desde la web, entra con Google, elige su negocio y su impresora, y queda en la bandeja del sistema.

**Este repo es público** (los instaladores se descargan de sus Releases). Nunca pongas aquí una clave secreta: solo la dirección de la base y la clave pública (`config.js`).

## Cómo se conecta con el panel (`C:\Users\luisf\Proyectos\ia-nativa-web`)

- **Pedidos nuevos:** escucha en tiempo real `Pedidos_dia` del negocio. Imprime los que tienen `impreso = false` y los marca `impreso = true`. Si falla, sube `intentos` y reintenta cada 10 s.
- **Otros documentos** (adiciones, cuentas, cierres): cola `Impresiones` (INSERT en tiempo real) y se marcan con la RPC `marcar_impresion`.
- **Reimprimir desde el panel:** `/api/reimprimir` pone `impreso = false` y la app lo vuelve a imprimir.
- **Quién imprime:** tabla `Dispositivos` (`imprime = true` en un solo equipo). Al activar este PC se borra `Restaurantes.fcm_token` para que el celular no imprima doble.
- **Diseño del ticket (desde la 1.3):** vive en el panel (Ajustes › Diseño de los tickets, tabla `disenos_impresion`, sql/85) y lo cambian el dueño y la IA. Se imprime al instante con el diseño guardado: la app lo baja de `GET /api/impresion/diseno` por detrás cada minuto (y después de imprimir si tiene más de 30 s), nunca antes de imprimir, y lo guarda en `config.json` (`disenoPanel`) para seguir igual sin internet. La primera vez sube a `POST /api/impresion/diseno/importar` lo que este equipo tenía distinto al de fábrica, solo a los papeles que nadie ha tocado en el panel. «Separar por estación» lo decide el panel si allá no dice «cada equipo». `plantilla.js` arma el ticket; `ui/disenar.html` ya no se abre (el botón lleva al panel).
- **`plantilla.js` es la fuente:** se copia al panel (`ia-nativa-web/src/modulos/impresion/plantilla.js`, con su `.d.ts`) y a Android (`node scripts/compartido.mjs` allá). Si cambias algo aquí, cópialo a los dos. Un diseño viejo tiene que imprimir igual (sin `opciones` = 4 renglones al final y una copia). `papeles()` saca todos los papeles de un pedido (estaciones y copias) y la usan el PC, el panel y Android.

## Sin internet (`sin-internet/`)

Con internet todo se hace en el panel y la app solo imprime. Sin internet (o con el panel caído) se abre su propio POS:

- `control.js` mira cada 15 s si responden el panel (`/api/salud`) y la base. Cada 5 min baja la copia del menú con `GET /api/impresion/copia` (productos, opciones, mesas abiertas, barrios, clientes de factura).
- Cada pedido tomado sin internet se guarda en el disco (`%APPDATA%\IA Nativa Impresion\sin-internet\cola-<negocio>.json`) antes de imprimirse, con número S-1, S-2… del día.
- Al volver la conexión los envía en orden a `POST /api/impresion/sin-internet` con la sesión de la persona. El panel recotiza, suma a la mesa abierta si la hay, no repite un pedido ya recibido (tabla `pedidos_sin_internet`) y emite la factura electrónica de quien la pidió.
- **Mesas:** `mesasAbiertas()` junta las abiertas de la copia (con sus productos) y las abiertas sin internet, menos las cerradas sin internet. Se les suman productos (adición), se imprime la cuenta y se cobran: el cierre (servicio, medio de pago, con cuánto paga, factura) va a la cola como `tipo: 'cierre'` y el panel lo aplica igual que al cerrar una mesa (servicio, alistar, despachado). La cuenta sale con el mismo formato que la base (`armar_cuenta`).
- La copia se renueva cada 5 min y ~30 s después de cada cambio en los pedidos del panel.
- `pedido.js` (totales, opciones, comanda por estación, cuenta de la mesa) se usa en la ventana y en el proceso principal.

```powershell
npm test               # pruebas de sin-internet
npm run sin-internet   # abre la app como si no hubiera internet (solo fuera del instalador)
```

Si el panel cambia alguna de estas tablas o columnas, hay que revisar esta app (y la de Android en `C:\Users\luisf\Proyectos\IARestaurantes`).

## Trabajar

```powershell
npm install
npm start          # abre la app sin instalar (sin actualizaciones automáticas)
```

## Publicar una versión

1. Sube `"version"` en `package.json` (si no sube, los equipos no ven la actualización).
2. Commit y push a `main`.
3. `$env:GH_TOKEN = (gh auth token); npm run publish` sube el instalador a un Release de GitHub.
4. El Release queda como borrador: publícalo (`gh release edit vX.Y.Z --draft=false`). Solo los publicados llegan a los equipos (al abrir y cada 6 h).

**Las actualizaciones no preguntan nada:** la versión nueva baja sola y se instala sin ventanas en un momento quieto (nada imprimiendo hace 3 min, nadie usando la ventana, con internet y sin pedidos por enviar); la app vuelve a abrir sola en unos 20 s, oculta si lo estaba. Si el PC se apaga antes, se instala al apagar. El instalador es de un clic (`oneClick`).

**No cambies** `appId` ni `name` en `package.json`: el primero hace que la versión nueva reemplace a la vieja y el segundo es la carpeta de datos (`%APPDATA%\ia-nativa-impresion`, fijada en `main.js`). El nombre visible (`productName`) sí se puede cambiar. `artifactName` tampoco: el enlace de descarga del panel lo usa.

Para probar una actualización en este PC sin publicar: arma dos versiones (`npx electron-builder --win --publish never -c.directories.output=<carpeta>`, la de prueba con versión `X-prueba.1`), instala la de prueba, sirve la carpeta de la final en `http://127.0.0.1:<puerto>` y abre la app instalada con `IAN_ACTUALIZAR_DESDE=http://127.0.0.1:<puerto>` (solo acepta 127.0.0.1; espera 5 s en vez de 3 min).

El enlace de descarga fijo es `https://github.com/vangoghdata/ia-nativa-impresion/releases/latest/download/IA-Nativa-Impresion-Setup.exe`.

Registros en el equipo del cliente: `%APPDATA%\ia-nativa-impresion\logs\main.log`.
