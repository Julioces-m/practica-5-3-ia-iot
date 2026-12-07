# Integración remota de la práctica 5.3

## Comprobaciones del puente

- `GET /health` devolvió **200** con `status: ok` y `database: conectado`. La señal de base de datos procede del propio backend.
- `GET /api/v1/auth/me`, `GET /api/v1/comandos/vehiculo/1` y `GET /api/v1/estado/vehiculos/1` devolvieron **401** sin Bearer.
- Los cuatro preflight de login, catálogo, estado y movimiento devolvieron **200** con autorización de origen para `https://julioces-m.github.io`, `http://localhost:5500` y `http://localhost:3000`. Los cuatro devolvieron **400** para `http://127.0.0.1:5500`. La comprobación de movimiento fue exclusivamente `OPTIONS`.
- El socket `wss://excavadora-iot-backend-bridge.vercel.app/api/ws` aceptó el Upgrade **101** con origen de Pages. La conexión de prueba se abrió sin credenciales, permaneció doce segundos sin eventos y se cerró. Esto verifica transporte, con autenticación aún pendiente. El [relay publicado](https://github.com/Julioces-m/vehiculo-iot-proxy/blob/main/api/ws.ts) muestra que el upstream por defecto incluye el vehículo 1 y que `/api/ws` retransmite tramas.
- El navegador abre un único panel tras confirmar la identidad REST, incluso cuando el catálogo o los movimientos estén bloqueados. Solo envía la trama documentada de autenticación. Filtra por vehículo, utiliza dos reintentos acotados y cierra o reabre el panel ante baja o renovación de sesión.
- Un evento `movimiento_individual` con `estado: ejecutado` e ID de orden se distingue como ACK informado por el backend. El estado físico no se deduce del HTTP ni del ACK. El CSV exporta campos permitidos y omite cuerpos de autenticación, cabeceras, contraseñas, tokens y audio.

## Auxiliar Ubuntu y HTTPS

El auxiliar se instaló en Ubuntu `ip-10-10-1-87` (Ubuntu 26.04.1 LTS, Python 3.14.4). El entorno usa `/opt/practica-5-3-ia-iot` y se ejecuta con el usuario `practica53`. La unidad [systemd](../deploy/practica-5-3-ai.service) está activa, con `Restart=on-failure` y listener en `127.0.0.1:8001`. La configuración protegida reside en `/etc/practica-5-3-ia-iot/auxiliar.env`, propiedad de root y con modo 0600. Las claves se transfirieron directamente al servidor por SSH después de recibir autorización específica.

La base HTTPS del auxiliar es `https://52.202.106.94/practica-5-3-ai`. Nginx añade solo dos ubicaciones exactas en el vhost existente de 443, para `/practica-5-3-ai/health` y `/practica-5-3-ai/voice/interpret`. El único cambio al vhost `/etc/nginx/sites-available/iot-vehiculo-api` es incluir `/etc/nginx/snippets/practica-5-3-ai.conf` dentro del bloque TLS. El respaldo original está en `/var/backups/practica-5-3-ia-iot/iot-vehiculo-api.pre-practica53`. Se comprobó la huella anterior del vhost y se ejecutó `nginx -t` antes y después, con recarga posterior. El [manifiesto de Vercel existente](https://github.com/Julioces-m/vehiculo-iot-proxy/blob/main/vercel.json) permanece intacto.

`GET /health` del auxiliar responde 200 por HTTPS con validación TLS. El POST sin JWT devuelve 401. El preflight acepta Pages, localhost:5500 y localhost:3000. Un origen ajeno recibió 400. Tras recargar Nginx, la salud del puente siguió devolviendo 200 y las lecturas protegidas sin autenticación, 401.

## Uso desde el teléfono

Abrir [GitHub Pages](https://julioces-m.github.io/practica-5-3-ia-iot/) y usar **Texto de prueba** para validar primero el flujo local. En Administración, iniciar sesión IoT y comprobar catálogo y estado. En Monitoreo, comprobar autenticación WSS, evento inicial y salud de RDS. La página carga la base HTTPS comprobada del auxiliar. Para probar el micrófono y sus alternativas, seguir la [guía de voz](asistente-de-voz.md).

La simulación queda como modo predeterminado. Una prueba de actuación requiere una instancia aislada y un dispositivo virtual autorizado que cumpla el requisito de ACK. Esta integración no registra un dispositivo virtual ni envía órdenes de producción.
