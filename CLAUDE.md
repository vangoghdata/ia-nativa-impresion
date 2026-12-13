# IA Nativa Impresión (app de Windows)

App de escritorio (Electron) que imprime los pedidos de un negocio en una impresora USB. El dueño la instala desde la web, entra con Google, elige su negocio y su impresora, y queda en la bandeja del sistema.

**Este repo es público** (los instaladores se descargan de sus Releases). Nunca pongas aquí una clave secreta: solo la dirección de la base y la clave pública (`config.js`).

## Cómo se conecta con el panel (`C:\Users\luisf\Proyectos\ia-nativa-web`)

- **Pedidos nuevos:** escucha en tiempo real `Pedidos_dia` del negocio. Imprime los que tienen `impreso = false` y los marca `impreso = true`. Si falla, sube `intentos` y reintenta cada 10 s.
- **Otros documentos** (adiciones, cuentas, cierres): cola `Impresiones` (INSERT en tiempo real) y se marcan con la RPC `marcar_impresion`.
- **Reimprimir desde el panel:** `/api/reimprimir` pone `impreso = false` y la app lo vuelve a imprimir.
- **Quién imprime:** tabla `Dispositivos` (`imprime = true` en un solo equipo). Al activar este PC se borra `Restaurantes.fcm_token` para que el celular no imprima doble.
- El diseño del ticket está en `plantilla.js` y se edita en `ui/disenar.html`.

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

El enlace de descarga fijo es `https://github.com/vangoghdata/ia-nativa-impresion/releases/latest/download/IA-Nativa-Impresion-Setup.exe`.

Registros en el equipo del cliente: `%APPDATA%\IA Nativa Impresion\logs\main.log`.
