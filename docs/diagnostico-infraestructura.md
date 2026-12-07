# Diagnóstico de infraestructura y procedencia del despliegue

Fecha de comprobación: 3 de diciembre de 2026, Ciudad de México.

## Directorio y repositorios

El directorio de trabajo fue `C:\Users\julio\OneDrive\Escritorio\practica-5-3-ia-iot`. Antes de la auditoría contenía únicamente `.git`, con rama `main` sin commits. Se reservó el proyecto exclusivamente para la práctica 5.3.

| Recurso leído | Estado observado | Relevancia |
|---|---|---|
| `iot_vehiculo_api` | `main` en `6e24fa4`, cinco commits por detrás de la referencia local `origin/main`. Cambios de trabajo previos en `app/routers/ws.py` y `app/schemas/schemas.py`. | Código antiguo ejecuta la transacción y publica el movimiento sin ACK. El router de catálogo carece de autenticación. |
| `iot_vehiculo_api-trabajo` | Worktree del mismo repositorio, limpio, en `codex/inventario-rds` (`59e0fc5`). | Contiene el refuerzo de seguridad de `6aca642` y documentación/SQL posteriores de inventario RDS en `54792d6` y `59e0fc5`. |
| `origin/main` local y `codex/linea-base-backend` | Ambas referencias en `e70bedc`. Inspección de objetos locales de Git. | Línea base autenticada con ACK, login y WebSocket separado por rol. |
| `Vercel` | Directorio vacío, incluidos archivos ocultos. | El manifiesto, la implementación del relay y su configuración efectiva quedan pendientes. |
| `WebSocket_IoT` | Proyecto distinto, rama `master` sin commits y archivos sin seguimiento. | Prototipo con `GET /status`, `POST /status` y `/ws`, con estado local. Su contrato difiere de la API de vehículos. |

La historia de primer padre relevante es `6e24fa4 → 167f09d → 2fd7d22 → 3fa9341 → 81042cf → e70bedc → 6aca642 → 54792d6 → 59e0fc5`. La coincidencia más cercana al servicio HTTPS es **la línea base de `e70bedc`**. Tanto `/api/v1/auth/me` como el catálogo exigen autenticación y el JSON de `/health` tiene solo `status` y `database`, como en ese commit. El árbol antiguo carece del router auth y `6aca642` y `59e0fc5` añaden `historial_ack: "proceso"` en salud. Esta atribución es por comportamiento visible. El SHA desplegado, el upstream HTTP y el upstream WSS siguen sin acreditarse mediante metadatos de Vercel o del host.

## Verificaciones HTTP desde el entorno

Base pública: [puente HTTPS de la excavadora](https://excavadora-iot-backend-bridge.vercel.app). Las primeras solicitudes desde el sandbox no abrieron TCP. Las pruebas públicas de diagnóstico con acceso de red autorizado dieron los resultados siguientes.

| Solicitud realizada | Resultado observado | Alcance |
|---|---|---|
| GET `/health` | 200, JSON `{"status":"ok","database":"conectado"}`. | La ruta pública alcanza el servicio de salud y este reporta conectividad a la base. |
| GET `/` | 200, `text/html`. | La portada pública es HTML. El `/` de FastAPI en los árboles inspeccionados devuelve JSON. |
| GET `/openapi.json`, `/docs`, `/redoc` | 404, texto plano, `X-Vercel-Error: NOT_FOUND`. | Vercel responde con un 404 de enrutamiento para esas URLs. FastAPI declara la aplicación sin deshabilitar su documentación. La ruta pública no alcanza ese esquema, y la regla concreta de forwarding no está disponible. |
| GET `/api/v1/auth/me` y GET `/api/v1/comandos/vehiculo/1` sin credenciales | 401, `WWW-Authenticate: Bearer`, JSON `{"detail":"Autenticacion requerida o sesion invalida"}`. | Confirma la frontera de autenticación pública. |
| OPTIONS para GET de catálogo con `authorization` | 200 y se admite el origen y encabezado solicitados. | Preflight para la consulta desde GitHub Pages. |
| OPTIONS para POST de login y para el POST de movimiento | 200 y se admiten origen y encabezados solicitados. | Solo preflight de CORS, sin cuerpo ni orden de movimiento. |
| GET HTTP ordinario `/api/ws` | Agotó el tiempo de espera a los ocho segundos, sin respuesta HTTP. | La solicitud carecía de Upgrade. El resultado no valida WSS ni permite clasificar la ruta como caída. |

Los GET de salud, catálogo y `/me` también devolvieron `Access-Control-Allow-Origin: https://julioces-m.github.io`, `Access-Control-Allow-Credentials: true` y `Vary: Origin` al enviar ese origen. Los preflights POST autorizaron `content-type`, `authorization` y `x-empresa-id`. Un preflight positivo acredita CORS para esos encabezados, pero no ejecuta el método anunciado ni acredita sus permisos. Los valores locales de `CORS_ORIGINS` por omisión son `http://localhost:3000,http://localhost:5173` en el árbol autenticado. El árbol antiguo configuraba `*`. GitHub Pages identifica el origen por esquema y host, independientemente del subdirectorio del repositorio. Con el origen probado hay compatibilidad CORS en las rutas HTTPS comprobadas sin cambiar las APIs. Un dominio distinto requeriría su propia comprobación.

## Puente WebSocket

El endpoint público informado es `wss://excavadora-iot-backend-bridge.vercel.app/api/ws`. El backend autenticado recibe `/ws/vehiculos/{vehiculo_id}`. El README de `59e0fc5` documenta la configuración esperada del relay, que incluye destino WSS, origen permitido y un secreto interno si se usa el puente TLS. El directorio local vacío impide comprobar si el relay público obtiene el ID de la ruta, de un parámetro o de otra configuración. Tampoco se verificaron el Upgrade, el origen permitido de WSS ni la autenticación end-to-end. CORS de REST y aceptación de `Origin` en WSS son comprobaciones independientes.

`ws_tls_bridge.py` en `59e0fc5` acredita el contrato del puente TLS interno: admite una ruta canónica `/ws/vehiculos/<id>` sin query, valida un encabezado interno, establece conexión WS con FastAPI local y retransmite frames en ambos sentidos. La ruta inválida da HTTP 404 y un encabezado de integración ausente o inválido da HTTP 401 en el handshake de ese puente. Ante un fallo del upstream durante el relay, la conexión puede cerrar con 1011. El cliente web se autentica con el frame de panel cuando se establece el canal. El secreto de integración corresponde al relay servidor a servidor.

Se inspeccionaron las pruebas existentes de TLS, autenticación, filtrado por vehículo, revocación y ACK (`tests/test_tls_bridge.py`, `tests/test_resource_security.py`, `tests/test_actuation.py`). No se ejecutaron. No se abrió una sesión WSS pública porque faltaba confirmar el mapeo del relay al router autenticado y el router antiguo puede cambiar estado en RDS al conectar. Tampoco hubo autenticación con un dispositivo real o simulado.

## RDS y diagnóstico sin hardware

En las versiones inspeccionadas, `GET /health` ejecuta `SELECT 1`. En las versiones autenticadas revisadas, una excepción puede producir un cuerpo con `status: "error"` y `database: "desconectado"` sin cambiar el estado HTTP a 5xx. El 200 y el contenido `ok/conectado` se verificaron juntos. La prueba informa conectividad a través de la API y no cubre procedimientos, integridad, cuentas o estado físico. El inventario local documenta una inspección de lectura previa de RDS MySQL 8.4.9, 23 tablas y el ensayo de migraciones sobre una instancia temporal. No se repitieron las consultas directas ni se ejecutaron scripts o migraciones.

| Variante | Movimiento válido sin dispositivo autenticado | Eventos anteriores a un fallo 503/504 |
|---|---|---|
| Árbol de `6e24fa4` con cambios locales | Puede guardar estado marcado como conectado e historial, emitir `movimiento_individual` y devolver 200 si valida y persiste. Un 200 de ese árbol acredita registro en la API. | La ruta antigua carece de ramas de 503/504 de entrega y ACK. |
| Línea base `e70bedc` | Sin dispositivo autenticado o si falla el envío, 503 antes de guardar y antes de anunciar `movimiento_individual`. | Si la orden ya se transmitió, la trama `orden` precede al 504 por ocho segundos sin ACK, o al 503 si el dispositivo se desconecta antes de confirmar. El evento de presencia `dispositivo_desconectado` puede salir por el flujo independiente del socket. |
| Seguridad `6aca642` / `59e0fc5` | Sin dispositivo listo, devuelve normalmente 503 `sin_entrega` tras pasar las validaciones. También puede rechazar antes por permisos, catálogo o bloqueo. | 503 `sin_entrega` si no se confirma el envío, con límite de dos segundos en el intento. 503 `desconectado` si cae el canal antes de confirmar. 504 `sin_confirmacion` si el envío retornó correctamente y vencen ocho segundos de espera. La trama `orden` puede preceder al fallo, y el socket puede anunciar una desconexión. |

En ambas variantes autenticadas, el flujo de movimiento individual publica `movimiento_individual` solo después de ACK válido. Los paneles pueden autenticarse y recibir su estado inicial aun sin dispositivo conectado, si sus permisos y la base lo permiten. Un 504 deja incierto el resultado físico de una orden transmitida. En `59e0fc5` una orden incierta puede bloquear movimientos posteriores hasta un DETENER confirmado. El ejecutor de demos tiene eventos propios, entre ellos `demo_detener` con `estado: "enviada"` antes del ACK. Los sockets y ACK se mantienen en memoria del proceso, por lo que el REST de actuación y el WSS del dispositivo deben alcanzar el mismo proceso para que el ACK se resuelva.

## Comprobaciones pendientes

| Pendiente | Evidencia necesaria |
|---|---|
| SHA exacto y rutas efectivas del relay | Configuración o metadatos de solo lectura del despliegue, incluido selector de vehículo, encaminamiento y origen permitido WSS. |
| Login, refresh, catálogo y estado autorizados | Prueba posterior con una cuenta de alcance mínimo y manejo local de la sesión. El catálogo vivo es necesario para confirmar filas activas de la unidad 1. |
| WSS autenticado desde GitHub Pages | Upgrade y recepción de `autenticacion_exitosa` y `conexion_inicial` con un panel autorizado, tras confirmar el mapeo al router autenticado. |
| Respuestas 200, 503 y 504 del movimiento en el despliegue | Se determinaron por lectura. No hubo POST de movimiento, envío de tramas de actuación ni prueba contra hardware. |

Los cuatro recursos IoT se abrieron en solo lectura. No se instalaron dependencias, no se modificaron AWS, Vercel ni RDS, y no se conectaron dispositivos. Las escrituras se limitaron a los cuatro archivos autorizados de 5.3.
