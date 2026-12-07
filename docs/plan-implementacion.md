# Plan de implementación de la práctica 5.3

Propuesta para una etapa posterior a la auditoría, sujeta a autorización. Los contratos existentes y el estado de verificación están en [contratos](contratos-api.md) y [diagnóstico](diagnostico-infraestructura.md).

## Cerrar los contratos del despliegue

1. Cotejar los commits locales con la revisión en ejecución y recuperar en solo lectura el mapeo del puente WSS, el selector de vehículo y el origen permitido. Confirmar que el panel llega al router autenticado antes de abrir una sesión WSS.
2. Con una cuenta existente autorizada y permisos mínimos, comprobar `/auth/me`, el catálogo real de la unidad 1 y su estado. Verificar login y renovación únicamente en la etapa autorizada, porque esas operaciones modifican sesiones. Una vez revisado el catálogo privado, conservar una referencia de códigos y nombres apta para la práctica local.
3. Acordar si `e70bedc` es la revisión efectiva también para movimientos. La seguridad de DETENER y de la asignación por unidad difiere de `6aca642`. Validar esos comportamientos con un backend aislado antes de considerar el control real.

## Frontend independiente

- HTML5, CSS3, Bootstrap 5 y JavaScript ES6+, publicado exclusivamente en GitHub Pages. El modo **local** se inicia por defecto y simula estados y eventos en el navegador. Funciona con una referencia local verificada del catálogo en cuanto esté disponible.
- Capturar audio mediante APIs del navegador, detener la toma a los ocho segundos como máximo y respetar 2 MB antes de subirla. Mostrar la transcripción y el comando propuesto. Someter la propuesta a validación contra el catálogo y pedir confirmación explícita antes de actuar. Invalidar propuestas al cambiar vehículo, sesión, catálogo o modo. Ante ambigüedad, dejar la orden sin confirmar.
- Habilitar posteriormente el modo conectado como selección explícita, con login al backend, lectura del catálogo del vehículo elegido y escucha WSS de panel. Hacer la renovación de sesión de forma serializada y restablecer el WSS con el JWT nuevo. Conservar los tokens en memoria y excluirlos de URLs, logs y almacenamiento persistente del frontend.
- STOP será un botón explícito que bypassa la interpretación de voz y cancela cualquier propuesta pendiente. En local detiene la simulación. En conectado usará el permiso de control del operador y el código 11 verificado en el catálogo de la unidad. La interfaz distingue una solicitud de parada de una parada confirmada. Si una orden queda incierta, mostrar su estado y evitar reenviarla automáticamente.

## Servicio auxiliar FastAPI

- Publicar el servicio HTTPS en EC2. `POST /voice/interpret` es un endpoint nuevo de la práctica. Se propone recibir el audio como multipart y los parámetros en campos validados. Aplicar el tope de 2 MB al leer el archivo, validar el formato y comprobar la duración efectiva en el servidor. Definir el modelo Pydantic del resultado antes de integrar el frontend.
- Usar Gemini y Groq como proveedores intercambiables. Restringir la propuesta a un comando del catálogo permitido para la unidad o a un resultado sin comando. Validar la respuesta del proveedor y devolver una propuesta con la transcripción, sin ejecutar una orden. Guardar las claves de proveedores en el entorno del servicio y mantenerlas fuera del frontend y de logs.
- CORS del auxiliar limitado al origen de GitHub Pages y a los orígenes locales que se habiliten para desarrollo. Aplicar límites de solicitud y de frecuencia al endpoint de voz. El navegador se comunica con el backend IoT para realizar el login y, en modo conectado, para enviar los movimientos autorizados. El auxiliar se limita a interpretar.

## Autenticación del auxiliar de IA

En el modo conectado, la opción compatible con el backend actual es presentar el **JWT de acceso del operador** al auxiliar vía HTTPS y hacer que FastAPI lo verifique con `GET /api/v1/auth/me` en el backend IoT. Para autorizar el catálogo de una unidad, consultar además `GET /api/v1/comandos/vehiculo/{vehiculo_id}` con ese mismo token, propagando solo el contexto empresarial necesario. El `/me` verifica sesión y permisos vigentes, y el GET de catálogo evalúa el acceso a la unidad. La decisión final de control sigue en el POST del backend IoT.

El auxiliar puede recibir un Bearer de corta vida en cada interpretación conectada. Debe excluirlo de logs, trazas, cachés y solicitudes a proveedores. El token de renovación, la contraseña del operador y la clave de firma permanecen fuera del auxiliar. No se observó un flujo OAuth de credenciales de cliente en las rutas existentes. En modo local, la simulación puede operar sin una sesión IoT. Si se habilita interpretación remota en ese modo, debe protegerse mediante autenticación propia del auxiliar antes de exponerla públicamente.

## Validación posterior

1. Probar audio en el navegador, límites de duración y tamaño, rechazo de resultados ajenos al catálogo, confirmación explícita y STOP independiente usando simulación. La opción de publicar el frontend requiere comprobar su origen real.
2. En un entorno aislado, cubrir pérdida de ACK, 503/504, sesiones revocadas, separación por vehículo, STOP con una orden pendiente y diferencias de respuesta según la revisión. Ejecutar las pruebas aisladas existentes cuando se autorice instalar dependencias.
3. Antes de habilitar la actuación física, comprobar el WSS público y concordancia de las versiones REST y WSS. El paso con hardware requiere autorización y validación controlada del comportamiento de DETENER.

## Cierre de esta etapa

La auditoría entrega contratos, diagnóstico y este plan, junto con `.gitignore`. La implementación, instalación de dependencias, publicación y pruebas físicas quedan para una autorización posterior.
