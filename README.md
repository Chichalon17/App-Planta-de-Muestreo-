# Paros · Planta de Muestreo (HEMCO)

App para registrar los paros de la planta de muestreo y ver cuántos minutos se pierden por cada falla.

- **Registrar**: primero se elige el tipo de paro (**Eléctrico**, **Mecánico** u **Operativo**), después la fase (Fase 1 o Fase 2; las operativas no llevan fase) y solo aparecen las fallas de esa categoría y fase. Si la falla es de una banda o de un muestreador, la app pregunta cuál (Banda 1 a 8, Muestreador 1 a 3). Luego fecha, hora de inicio y de fin (los minutos se calculan solos) y un comentario.
- **Paro en curso**: si el paro todavía sigue, se guarda sin hora de fin y después se toca **Terminar ahora**.
- **Paros**: lista por día con el total de minutos de cada día. Cada quien edita o borra los suyos; el administrador y el encargado, todos.
- **Gráfica**: minutos por falla, por tipo (eléctrico, mecánico, operativo), por día y por banda o muestreador, con filtro de fechas. Exporta a Excel desde la PC o el navegador.
- **Ajustes** (administrador): usuarios con rol, cargo y cédula (igual que la app de inventario), cargos y el catálogo de fallas (agregar, renombrar u ocultar).
- **Sin conexión**: los paros se guardan en el teléfono y se envían solos cuando vuelve la señal.
- **Plataformas**: APK para Android, app web instalable (PWA) para iPhone desde Safari y navegador en la PC.

Las animaciones, el inicio con el logo de Mineros, el login con usuario o cédula, los roles y el modo sin conexión vienen de la app de inventario de HEMCO.

## Base de datos

Usa su **propia base D1 en Cloudflare, llamada `paros-hemco`**, en la misma cuenta que el inventario pero **separada**: no toca la base `inventario-hemco`. Por eso las cuentas de usuario son propias de esta app (el primer administrador se crea solo al publicar, y los demás usuarios se crean en Ajustes).

Tablas (`backend/migrations/0001_init.sql`): `users` y `cargos` (misma estructura que el inventario), `paro_fallas` (catálogo), `paros` y `paro_sync_log`.

## Catálogo inicial de fallas

| Tipo | Fase | Fallas |
|---|---|---|
| Eléctrico | 1 | Motor de banda en fallo (Banda 1 a 8), motor de muestreador en fallo (1 a 3), motor de la zaranda, motor de trituradora, vibroking 4 en las tolvas |
| Eléctrico | 2 | Resistencia del divisor rotatorio, controladores de temperatura, falla de breaker del divisor empacador |
| Mecánico | 1 | Caja de reducción (Banda 1 a 8), raspador en mal estado, rodo en mal estado, banda desentrada, cadena de muestreador rota |
| Mecánico | 2 | Rodos de arrastre, sello, cuchilla de corte, resortes de sartenes, plástico con empalme defectuoso, cambio de plástico |
| Operativo | – | Falta de camiones, falta de volquetes, muestreadores pegados por mucho mineral, error en el etiquetado |

Cada tipo y fase tiene además **"Otra"**, que pide explicar en el comentario.

## Puesta en marcha (una sola vez)

1. Creá un repositorio nuevo en GitHub y subí esta carpeta tal cual (con la carpeta `.github`).
2. En el repositorio nuevo: **Settings → Secrets and variables → Actions → New repository secret**. Creá estos secretos:
   - `CLOUDFLARE_API_TOKEN`: el **mismo token** que usa el inventario (tiene permiso de Workers y D1).
   - `CLOUDFLARE_ACCOUNT_ID`: el **mismo Account ID** del inventario.
   - `JWT_SECRET`: un texto largo y secreto nuevo (mínimo 20 letras y números al azar).
   - `ADMIN_USER` y `ADMIN_PASSWORD`: tu usuario y contraseña de administrador para esta app (mínimo 6 caracteres).
   - La APK se firma siempre con la misma llave, que se calcula desde `JWT_SECRET` (`app/firma/firma_fija.py`). Así cada versión nueva se instala encima sin desinstalar. **No cambies `JWT_SECRET`**: si lo cambias, la siguiente APK tendrá otra firma y habrá que desinstalar una vez. (Si algún día pones `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD`, se usa esa llave en su lugar.)
3. **Actions → Publicar → Run workflow**. Al terminar:
   - Se crea la base `paros-hemco` (solo la primera vez) con sus tablas y el catálogo de fallas.
   - El servidor queda en `https://paros-hemco-api.<tu-subdominio>.workers.dev`.
   - La app web (iPhone y PC) la sirve el mismo servidor, en su dirección: `https://paros-hemco-api.<tu-subdominio>.workers.dev/`. No hace falta GitHub Pages.
   - La **APK** queda en **Releases** con el nombre `Paros-HEMCO.apk`.

Cada cambio que se sube vuelve a publicar todo solo.

## Instalar

- **Android**: descargá `Paros-HEMCO.apk` desde Releases en el teléfono, abrila y permití "instalar apps de origen desconocido".
- **iPhone**: abrí la dirección de la app web en **Safari**, tocá Compartir y **Agregar a pantalla de inicio**.
- **PC**: abrí la dirección de la app web en el navegador.

## Desarrollo

```bash
cd backend && pip install fastapi uvicorn httpx pytest pytest-asyncio
python -m pytest                                  # pruebas del servidor
JWT_SECRET=dev python server_local.py             # servidor local con SQLite en :8000
python scripts/create_admin.py cesar "César" clave123 | sqlite3 paros.db   # primer admin local
cd ../app && npm install && npm run vendor && python -m http.server -d www 5173
```

Para probar la app contra el servidor local, cambiá `DEFAULT_API` en `app/www/js/config.js` a `http://localhost:8000`.

## Novedades (16-dic-2026)

- **Camiones por día**: pestaña "Camiones". Al cerrar el día se anota la fecha, la hora en que paró la planta, cuántos camiones se procesaron y un comentario opcional (por ejemplo: "hoy la planta paró a las 10:30 p. m. con 120 camiones"). Un registro por fecha. En Gráficas salen los camiones por día, el promedio, el mejor día y los minutos de paro por camión; el Excel trae la hoja "Camiones".
- **Roles supervisor y jefe**: solo ven las gráficas de paros y de camiones; no registran ni editan. Los trabajadores, encargados y el administrador registran.
- **Fotos de los paros**: se toman con la cámara o se eligen de la galería al registrar, o después desde el botón "Foto" del paro. Se reducen en el teléfono (unos 150 a 300 KB) y se guardan en la base D1; hasta 6 por paro.
- **Aviso por WhatsApp**: al guardar un paro se ofrece abrir WhatsApp con el mensaje listo (tipo, falla, hora, duración, comentario, quién reportó); la persona elige el grupo y toca Enviar. También hay un botón WhatsApp en cada paro.
- La migración `0002_turnos_fotos_roles.sql` rehace la tabla `users` para aceptar los roles nuevos conservando a todos los usuarios con el mismo id, y crea `turnos` y `paro_fotos`. La tabla `turnos` quedó sin uso (vacía) cuando los camiones pasaron a contarse por día; no se borra.

## Novedades (16-dic-2026, noche)

- **Registro al toque**: se elige tipo, fase, falla y banda, y al tocar "Registrar paro" empieza a contar desde ese momento y se sube enseguida. Si el paro empezó antes, se abre "¿Empezó antes? Poner la hora".
- **Paro terminado**: el paro en curso sale arriba en "Registrar" con un contador que avanza solo y un botón grande "Paro terminado" que guarda la hora de fin.
- **WhatsApp corto**: al registrar, "Planta de muestreo paró por (falla) a las (hora)"; al terminar, "Planta de muestreo reanuda operación a las (hora)"; al guardar los camiones, "Se finalizó operación en planta de muestreo con N camiones a las (hora)". Sin nombre de quien reporta.
- **Avisos**: encargados, supervisores y jefes reciben un aviso cuando la planta para y otro cuando reanuda.
- **Inicio del día**: en la pestaña "Día", el botón "Planta inicia operación" guarda la hora y arma el WhatsApp "Planta de muestreo inicia a operar a las (hora)". Sale también en el Excel y el PDF. Migración `0004_inicio_del_dia.sql` (solo agrega la tabla `inicios_dia`).
- **Roles**: registran los trabajadores (también ven el historial y las gráficas). Encargado, supervisor y jefe solo ven las gráficas. El administrador tiene todo y maneja los usuarios.
- **Exportar**: las gráficas se exportan a Excel y a PDF (en el teléfono se pueden compartir directo).
- **Borrar un paro**: solo en los primeros 5 minutos después de registrarlo; después solo se edita. Lo revisa también el servidor, para todos.

## Novedades (16-dic-2026, historial para jefaturas)

- **Supervisor, jefe y superintendente** ven el historial de paros y las gráficas, y exportan a Excel o PDF. No registran, no editan ni borran. El encargado sigue viendo solo las gráficas.
- **Rol superintendente**: nuevo, con los mismos permisos que jefe; recibe los avisos cuando la planta para y cuando reanuda.
- Migración `0005_rol_superintendente.sql`: rehace la tabla `users` (como la 0002) solo para aceptar el rol nuevo, conservando a todos los usuarios con su mismo id, clave y datos.

## Novedades (17-dic-2026)

- **Excel y PDF en la APK**: el archivo se guarda en el teléfono y se abre el menú de compartir para enviarlo por WhatsApp o correo, o guardarlo en Drive o Archivos. Usa los complementos de Capacitor `@capacitor/filesystem` y `@capacitor/share`. Sin cambios en la base.

## Aviso de cada paro (16-dic-2026)

- Supervisores, jefes y el administrador pueden activar en la pestaña Gráficas un aviso que les llega al teléfono cada vez que se registra un paro (tipo, falla, hora y quién lo reportó).
- Funciona con Web Push estándar, sin cuentas externas: en Android con Chrome (versión web), en el iPhone con la app agregada a la pantalla de inicio (iOS 16.4 o más nuevo) y en la PC. La llave con que el servidor firma los avisos se crea sola y se guarda en la tabla `ajustes`.
- La APK no recibe estos avisos; para eso haría falta Firebase Cloud Messaging (un proyecto de Firebase propio).
- Migración `0003_avisos_y_camiones_por_dia.sql`: solo agrega las tablas `ajustes`, `push_suscripciones` y `camiones_dia`. No toca las existentes.
