# Contratos de la API IoT para la práctica 5.3

Auditoría del 3 de diciembre de 2026. Las rutas y estructuras se comprobaron en los árboles locales y en los commits indicados. Las respuestas JSON de ejemplo representan el contrato del código, con valores ilustrativos. Las comprobaciones HTTP en vivo se detallan en [diagnóstico](diagnostico-infraestructura.md).

## 21 operaciones preexistentes

Todas las rutas de la tabla tienen el prefijo `/api/v1`. La columna de permisos describe la rama `codex/inventario-rds` (`59e0fc5`), que contiene el código de seguridad de `6aca642`. La política exacta del despliegue debe confirmarse antes de integrar.

| # | Método | Ruta relativa | Finalidad | Permiso en la rama auditada |
|---:|---|---|---|---|
| 1 | POST | `/vehiculos` | Registrar un vehículo (201). | `vehiculos.crear`, ámbito de inventario. |
| 2 | GET | `/vehiculos` | Listar vehículos visibles para el usuario. | `vehiculos.ver`. |
| 3 | GET | `/vehiculos/{vehiculo_id}` | Consultar el detalle de un vehículo. Las secciones se autorizan por separado. | `vehiculos.ver`. |
| 4 | PUT | `/vehiculos/{vehiculo_id}` | Actualizar los datos del vehículo. | `vehiculos.editar`. |
| 5 | DELETE | `/vehiculos/{vehiculo_id}` | Desactivar el vehículo. | `vehiculos.desactivar`. |
| 6 | POST | `/comandos` | Crear un comando para el vehículo (201). | `vehiculos.editar`. |
| 7 | GET | `/comandos/vehiculo/{vehiculo_id}` | Leer el catálogo asociado al vehículo. | `vehiculos.ver`. |
| 8 | PUT | `/comandos/{comando_id}` | Actualizar el comando y su estado activo. | `vehiculos.editar`. |
| 9 | DELETE | `/comandos/{comando_id}` | Desactivar el comando. DETENER está protegido. | `vehiculos.editar`. |
| 10 | POST | `/estado/vehiculos/{vehiculo_id}/movimiento` | Solicitar un movimiento individual o DETENER. | `vehiculos.controlar`. |
| 11 | GET | `/estado/vehiculos/{vehiculo_id}` | Consultar el estado del vehículo. | `vehiculos.monitorear`, capacidad de monitoreo por unidad. |
| 12 | GET | `/historial/vehiculos/{vehiculo_id}` | Consultar hasta diez confirmaciones individuales recientes. | `vehiculos.monitorear`, capacidad de historial por unidad. |
| 13 | POST | `/demos` | Crear una demo (201). | `vehiculos.editar`. |
| 14 | GET | `/demos/vehiculo/{vehiculo_id}` | Listar las demos del vehículo. | `demos.ver`. |
| 15 | PUT | `/demos/{demo_id}` | Actualizar una demo. | `vehiculos.editar`. |
| 16 | DELETE | `/demos/{demo_id}` | Eliminar una demo. | `vehiculos.editar`. |
| 17 | POST | `/demos/{demo_id}/movimientos` | Agregar un paso a la demo (201). | `vehiculos.editar`. |
| 18 | GET | `/demos/{demo_id}/movimientos` | Leer los pasos ordenados de la demo. | `demos.ver`. |
| 19 | PUT | `/demos/movimientos/{movimiento_id}` | Actualizar un paso. | `vehiculos.editar`. |
| 20 | DELETE | `/demos/movimientos/{movimiento_id}` | Eliminar un paso. | `vehiculos.editar`. |
| 21 | POST | `/demos/{demo_id}/ejecutar` | Aceptar la solicitud de ejecución. | `demos.ejecutar` y `vehiculos.controlar`. |

Para presentar las 21 operaciones solicitadas, la tabla agrupa vehículos, comandos, estado, historial y demos hasta ejecución. El recuento literal del código incluye también `POST /api/v1/demos/vehiculo/{vehiculo_id}/cancelar` en ambos árboles (22.ª ruta funcional). En `59e0fc5` exige los permisos de ejecución y control y devuelve 202 con `status: "cancelacion_solicitada"`. La confirmación se comunica por separado. Esa rama restringe las demos de vehículos asignados a empresas porque su visibilidad no está acreditada en el esquema.

La versión autenticada añade las cuatro rutas de sesión de abajo y `POST /api/v1/dispositivos` (201, `vehiculos.editar` con ámbito de inventario). El total en `59e0fc5` es de 27 operaciones HTTP de negocio bajo `/api/v1`, además de `GET /`, `GET /health`, la documentación automática de FastAPI y la ruta WebSocket.

## Sesión REST y JWT

Fuente: `app/routers/auth.py`, `app/schemas/auth.py`, `app/services/auth_service.py`, `app/auth/{security,dependencies}.py`.

- `POST /api/v1/auth/login` recibe JSON con `correo` (string de 5 a 150 caracteres) y `password` (string de 1 a 128). Recorta el correo. Devuelve 200 con el sobre de tokens. El código devuelve 401 con `{"detail":"Correo o contraseña incorrectos"}` si falla la autenticación, incluida cuenta inactiva o bloqueada. Cinco fallos activan un bloqueo de 15 minutos. La validación del cuerpo puede devolver 422.
- `POST /api/v1/auth/refresh` recibe `{"refresh_token":"<token opaco>"}` (50 a 200 caracteres) y devuelve el mismo sobre con ambos tokens nuevos. Invalida la sesión anterior. La reutilización de un token revocado revoca toda la familia. Devuelve 401 por token inválido, revocado, expirado o usuario inactivo, y 422 por cuerpo inválido. La renovación se debe serializar.
- `POST /api/v1/auth/logout` recibe el mismo cuerpo y devuelve 200 con `mensaje`, tanto si revoca la sesión como si ya no estaba vigente.
- `GET /api/v1/auth/me` exige `Authorization: Bearer <access_token>`. Su respuesta 200 incluye `id_usuario`, `nombre`, `apellidos`, `correo`, `roles`, `permisos_globales` y `permisos_por_empresa` (objeto con IDs de empresa como claves y arreglos de permisos). Se observó en vivo el 401 sin Bearer, con `WWW-Authenticate: Bearer`.

```json
{"correo":"operador@example.invalid","password":"<contraseña>"}
```

```json
{"access_token":"<JWT>","refresh_token":"<token opaco>","token_type":"bearer","expires_in":900}
```

`expires_in` se expresa en segundos. Los defaults locales son 15 minutos de acceso y siete días de renovación. El JWT usa el algoritmo configurado (default HS256) y contiene `sub` como cadena numérica, `sid`, `type: "access"`, `jti`, `iat` y `exp`. El servidor verifica firma, vencimiento, sesión vigente en MySQL, cuenta activa y permisos actuales. El refresh es opaco y se almacena su huella SHA-256.

## Catálogo de comandos

`GET /api/v1/comandos/vehiculo/1` requiere Bearer y `vehiculos.ver` sobre el vehículo. En `e70bedc`, el GET resuelve la unidad desde la ruta sin un argumento `X-Empresa-ID`. En `59e0fc5` verifica ese encabezado si se envía y exige membresía de empresa activa y asignación individual en unidades empresariales. Para una unidad sin empresa exige `SUPERADMIN` con permiso global. Los comandos de inventario se gestionan con `vehiculos.editar` y quedan fuera de la práctica.

El GET entrega directamente el arreglo de filas de `sp_obtener_comandos_vehiculo(1)` sin un modelo de respuesta ni transformación. El servicio consume `id_comando`, `nombre`, `codigo` y `activo`. El inventario de MySQL registra además las columnas `id_vehiculo` y `descripcion` (nullable). El código de la ruta no fija si el procedimiento devuelve columnas adicionales ni la representación JSON exacta de `activo`. El 401 observado no mostró filas. El inventario histórico contiene 23 filas de comandos en toda la tabla y carece de un desglose de filas activas del vehículo 1.

| Código de protocolo | Nombre del enum |
|---:|---|
| 1 | `AVANZAR` |
| 2 | `RETROCEDER` |
| 3 | `GIRAR_IZQUIERDA` |
| 4 | `GIRAR_DERECHA` |
| 5 | `SUBIR_BRAZO` |
| 6 | `BAJAR_BRAZO` |
| 7 | `ABRIR_PALA` |
| 8 | `CERRAR_PALA` |
| 9 | `LUZ` |
| 10 | `SONIDO` |
| 11 | `DETENER` |

Mapa verificado en `ComandoMovimiento`. La descripción del campo de movimiento en `e70bedc` dice erróneamente «9: DETENER»; el enum y el código de actuación asignan DETENER a 11. Para el movimiento individual, `59e0fc5` indexa filas activas por `codigo`. `e70bedc` compara también el valor recibido con `nombre` e `id_comando` al resolver la fila, aunque el cuerpo exige el enum numérico. La respuesta privada del GET es necesaria para confirmar los IDs, etiquetas, descripciones y disponibilidad del vehículo 1.

## Movimiento individual

`POST /api/v1/estado/vehiculos/{vehiculo_id}/movimiento`, con `Content-Type: application/json` y Bearer en las versiones autenticadas. El cuerpo exige `comando` del enum. `origen` admite string o null y por omisión vale `"ThunderClient"`. El servicio de `e70bedc` usa el origen recibido. En `59e0fc5` se fija a `"Individual"` al registrar y notificar.

```json
{"comando":1,"origen":"Practica5.3"}
```

`e70bedc` usa `require_permission("vehiculos.controlar")`. Un permiso global basta para esa dependencia. Si se usa un permiso empresarial, exige `X-Empresa-ID` (400 si falta, 403 si falta el permiso en esa empresa). `59e0fc5` resuelve la empresa real por vehículo. Exige asignación individual con capacidad de control en unidades empresariales y comprueba el encabezado opcional, cuando se envía. Revalida antes del envío.

Ejemplo de 200 para `e70bedc`, tras ACK válido y persistencia:

```json
{
  "status": "ok",
  "mensaje": "Movimiento confirmado por el dispositivo",
  "data": {
    "tipo_evento": "movimiento_individual",
    "vehiculo_id": 1,
    "id_orden": "<UUID>",
    "comando": "AVANZAR",
    "codigo": 1,
    "estado": "ejecutado",
    "origen": "Practica5.3",
    "timestamp": "2026-12-03T18:00:00"
  }
}
```

`59e0fc5` conserva el sobre básico, emite timestamp UTC con offset y añade `persistido: true|false` cuando incorpora la confirmación al historial en memoria. Si la confirmación ya está registrada, devuelve el sobre sin `persistido`. Puede devolver 200 con `persistido: false` tras un ACK válido si falla la escritura a MySQL. En `e70bedc` esa falla devuelve 500 antes de notificar al panel, aun cuando el dispositivo ya reportó ejecución.

| HTTP | `e70bedc` | `59e0fc5` |
|---:|---|---|
| 400 | Comando no válido para el vehículo, código de catálogo inválido o falta el encabezado para permiso empresarial. | Comando normal ausente del catálogo activo. |
| 401 | Token ausente o inválido, o sesión no vigente. | Igual. |
| 403 | Permiso insuficiente. | Permiso, contexto empresarial o asignación insuficientes. |
| 404 | Vehículo ausente o inactivo. | Vehículo ausente o inactivo. |
| 409 | No se pudo registrar la orden pendiente. | Orden interrumpida, unidad bloqueada o DETENER ausente del catálogo. |
| 422 | Cuerpo o parámetros que fallan la validación. | Igual. |
| 500 | Fallo del servidor, incluida persistencia tras ACK. | Fallos internos que se propaguen. La persistencia tras ACK se comunica mediante `persistido`. |
| 503 | No se pudo enviar la orden al dispositivo, o se desconectó antes de confirmar. | `sin_entrega` o `desconectado` en el flujo auditado. |
| 504 | Vencen ocho segundos después del envío sin ACK válido. | `sin_confirmacion`, tras ocho segundos sin ACK válido. |

En `e70bedc`, los 503 y 504 tienen `detail` como string: `"No se pudo enviar la orden al dispositivo"`, `"El dispositivo se desconecto antes de confirmar"` o `"El dispositivo no confirmo la ejecucion a tiempo"`. Ejemplo de un 504 en `59e0fc5`:

```json
{
  "detail": {
    "mensaje": "La ejecución no se confirmó",
    "id_orden": "<UUID>",
    "orden_enviada": true,
    "estado": "sin_confirmacion"
  }
}
```

## WebSocket interno

En `e70bedc` y `59e0fc5`, FastAPI atiende `/ws/vehiculos/{vehiculo_id}`. El primer frame debe ser texto JSON y llegar en diez segundos. El token debe ser string no vacío de hasta 4096 caracteres. El panel se autentica con el mismo JWT de acceso y necesita `vehiculos.monitorear` y acceso de monitoreo a la unidad.

```json
{"tipo_evento":"autenticacion_panel","token":"<JWT de acceso>"}
```

```json
{"tipo_evento":"autenticacion_exitosa","rol_conexion":"panel","vehiculo_id":1}
```

El siguiente evento es `conexion_inicial`, con `vehiculo_id` y `estado` serializado desde `sp_obtener_estado` (puede ser null en la rama de seguridad). Los eventos del panel incluyen `movimiento_individual`, `dispositivo_conectado` y `dispositivo_desconectado` (estos últimos con `vehiculo_id` y `conectado`), así como `demo_inicio`, `demo_movimiento`, `demo_detener`, `demo_fin`, `demo_cancelada` y `demo_error` en el ejecutor de `59e0fc5`.

Los sockets se agrupan por ID de vehículo. El panel es receptor y se cierra con 1008 ante mensajes de aplicación después de autenticarse. La rama de seguridad revalida sesión, acceso y empresa antes de cada entrega y cada dos segundos aproximadamente. Revocación, vencimiento o cambio de ámbito dan 1008. Un fallo interno puede cerrar con 1011. El broadcast de movimiento de esa rama filtra también por empresa vinculada al pedido.

El backend reconoce el rol dispositivo con `{"tipo_evento":"autenticacion_dispositivo","token":"<credencial del dispositivo>"}`. Mantiene una conexión de dispositivo vigente por unidad y proceso. El servidor envía `{"tipo_evento":"orden","id_orden":"<UUID>","codigo":1}` a ese socket y solo acepta como confirmación `{"tipo_evento":"ack","id_orden":"<mismo UUID>","codigo":1,"estado":"ejecutado"}` en la conexión vigente de la misma unidad. Los ACK tardíos, duplicados o sin coincidencia no resuelven la orden. Este contrato se recuperó del código y queda pendiente la verificación del puente público.
