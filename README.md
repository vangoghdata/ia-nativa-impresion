# IA Nativa · Impresion (app de escritorio para Windows)

App que el dueño descarga de tu web e instala. Inicia sesion con su Google,
elige su restaurante y su impresora USB. Vive en la bandeja, arranca con Windows,
la sesion persiste y **se actualiza sola** (GitHub Releases).

Novedades: impresion **nativa** (sin PowerShell), **reintentos con aviso** cuando
la impresora falla (notificacion de Windows + barra roja), y **panel de ultimos
pedidos** con boton de **reimprimir** para el dueño.

---

## A) Configuracion tuya, una sola vez

### 1. Base de datos (SQL Editor de Supabase)
```sql
alter table "Pedidos_dia" add column if not exists impreso  boolean not null default false;
alter table "Pedidos_dia" add column if not exists intentos int     not null default 0;
update "Pedidos_dia" set impreso = true;   -- no reimprimir historial al arrancar
```

### 2. Login de Google
Supabase -> Authentication -> URL Configuration -> Redirect URLs:
```
http://localhost:9788/callback
```

### 3. Repo de descargas (GitHub)
Crea un repo **publico** (ej. `vangoghdata/ia-nativa-impresion`) solo para el
instalador. Ya esta configurado en `package.json` -> `"publish"`.

---

## B) Publicar una version (con auto-actualizacion)
Necesitas un token de GitHub (fine-grained, con permiso Contents: Read and write,
solo para ese repo). En PowerShell, dentro de la carpeta:
```powershell
$env:GH_TOKEN="github_pat_tu_token"
npm install     # solo la primera vez
npm run publish
```
Esto construye y **sube** el `.exe`, `latest.yml` y `.blockmap` a un Release.

Para una **version nueva**:
1. Sube el numero en `package.json` -> `"version"` (ej: 1.0.1).
2. `npm run publish`.
3. Las apps de los clientes lo detectan (al abrir y cada 6h), lo descargan y
   muestran "Reiniciar e instalar".

> El numero de version DEBE subir en cada release, o no detecta la actualizacion.

### Boton de descarga en tu web (Vercel / Next.js)
URL permanente que siempre da la ultima version (no se cambia nunca):
```jsx
<a href="https://github.com/vangoghdata/ia-nativa-impresion/releases/latest/download/IA-Nativa-Impresion-Setup.exe" className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 font-semibold text-white transition hover:bg-indigo-500">
  Descargar para Windows
</a>
```

---

## C) Lo que hace el cliente
1. Descarga el .exe e instala (SmartScreen: "Mas informacion" -> "Ejecutar de todos modos").
2. Conecta la impresora USB e imprime una "pagina de prueba" desde Windows.
3. Abre la app -> Iniciar sesion con Google.
4. Elige su restaurante y su impresora -> "Imprimir ticket de prueba" -> "Activar impresion".

En el panel "Ultimos pedidos" ve los tickets con su estado (impreso / pendiente /
fallo) y puede **reimprimir** cualquiera con un boton. Si un ticket no logra
imprimirse, sale una **notificacion de Windows** y una barra roja en la app.

---

## Notas
- **Un PC = un restaurante.**
- **No imprime doble con Android:** al activar, la PC se marca como impresor y
  limpia el `fcm_token` del restaurante.
- **Reintentos:** si la impresora falla (papel/apagada), reintenta cada 10s y avisa
  tras 3 fallos. Nunca marca el ticket como impreso hasta que salga -> no se pierde.
- **Reimprimir desde afuera (web/n8n):** `update "Pedidos_dia" set impreso=false, intentos=0 where id=:id;`
- **Logs:** `%APPDATA%\IA Nativa Impresion\logs\main.log` en la PC del cliente.
- **Antivirus:** si marca el .exe (falso positivo por no estar firmado), reportalo en
  Norton/Microsoft. Solucion de raiz: certificado de firma de codigo (de pago).

## Probar sin instalar
```
npm install
npm start
```
(En desarrollo las auto-actualizaciones estan desactivadas a proposito.)
