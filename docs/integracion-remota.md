# Integración remota de la práctica 5.3

## Comprobaciones del puente

- `GET /health` devolvió **200** con `status: ok` y `database: conectado`. La señal de base de datos procede del propio backend.
- `GET /api/v1/auth/me`, `GET /api/v1/comandos/vehiculo/1` y `GET /api/v1/estado/vehiculos/1` devolvieron **401** sin Bearer.
- Los cuatro preflight de login, catálogo, estado y movimiento devolvieron **200** con autorización de origen para `https://julioces-m.github.io`, `http://localhost:5500` y `http://localhost:3000`. Los cuatro devolvieron **400** para `http://127.0.0.1:5500`. La comprobación de movimiento fue exclusivamente `OPTIONS`.
- El socket `wss://excavadora-iot-backend-bridge.vercel.app/api/ws` aceptó el Upgrade **101** con origen de Pages. La conexión de prueba se abrió sin credenciales, permaneció doce segundos sin eventos y se cerró. Esto verifica transporte, con autenticación aún pendiente. El [relay publicado](https://github.com/Julioces-m/vehiculo-iot-proxy/blob/main/api/ws.ts) muestra que el upstream por defecto incluye el vehículo 1 y que `/api/ws` retransmite tramas.
- El navegador abre un único panel tras confirmar la identidad REST, incluso cuando el catálogo o los movimientos estén bloqueados. Solo envía la trama documentada de autenticación. Filtra por vehículo, utiliza dos reintentos acotados y cierra o reabre el panel ante baja o renovación de sesión.
- Un evento `movimiento_individual` con `estado: ejecutado` e ID de orden se distingue como ACK informado por el backend. El estado físico no se deduce del HTTP ni del ACK. El CSV exporta campos permitidos y omite cuerpos de autenticación, cabeceras, contraseñas, tokens y audio.

## Auxiliar Ubuntu y HTTPS

El identificador `ip-10-10-1-87` corresponde al nombre privado comunicado del host. La máquina de desarrollo requiere una ruta administrativa existente, por ejemplo bastión o sesión SSM, y una identidad autorizada. Un Upgrade correcto en el puente no concede acceso al servidor. El [manifiesto público de Vercel](https://github.com/Julioces-m/vehiculo-iot-proxy/blob/main/vercel.json) contiene los rewrites de la API existente y de `/health`. Antes de ampliar el proxy se necesita inspeccionar en el host el terminador TLS, el dueño de cada listener y la disponibilidad de 8001.

La unidad [systemd](../deploy/practica-5-3-ai.service) está preparada para un usuario de sistema dedicado y un listener de loopback en 8001. El servicio lee un archivo de entorno protegido por root en `/etc/practica-5-3-ia-iot/auxiliar.env`. Las claves se configuran directamente en el servidor. La carpeta de aplicación requiere el backend y el catálogo compartido en `frontend/assets/catalogo.json`.

Si el acceso administrativo permite confirmar el proxy existente, se puede evaluar un prefijo dedicado en ese proxy para el auxiliar. Debe llegar por HTTPS con certificado válido y enviar al auxiliar sus rutas internas `/health` y `/voice/interpret`. El frontend acepta como base HTTPS un prefijo de ese tipo. Corresponde comparar las rutas existentes antes y después del cambio, validar la configuración y comprobar el preflight de Pages antes de exponerlo. El 8001 permanece en loopback.

## Uso desde el teléfono

Abrir el sitio de Pages y usar **Texto de prueba** para validar primero el flujo local. En Administración, iniciar sesión IoT y comprobar catálogo y estado. En Monitoreo, comprobar la autenticación WSS, el evento inicial y la salud de RDS. Para interpretar con Gemini o Groq es necesaria la base HTTPS comprobada del auxiliar. La página de producción inicia ese campo vacío. Para probar el micrófono y sus alternativas, seguir la [guía de voz](asistente-de-voz.md).

La simulación queda como modo predeterminado. Una prueba de actuación requiere una instancia aislada y un dispositivo virtual autorizado que cumpla el requisito de ACK. Esta integración no registra un dispositivo virtual ni envía órdenes de producción.
