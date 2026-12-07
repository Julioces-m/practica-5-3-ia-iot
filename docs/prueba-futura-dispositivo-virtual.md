# Plan de prueba futura con dispositivo virtual

Objetivo: comprobar en un entorno autorizado y aislado el flujo de entrega, ACK y eventos sin conectar hardware. La prueba queda pendiente. Esta etapa no contiene un emulador de dispositivo.

1. Elegir la revisión exacta del backend autenticado y preparar una instancia aislada del código existente con una base de prueba y un vehículo de prueba. Mantener la configuración de producción y las 21 APIs sin cambios. Segregar red y credenciales.
2. Obtener una sesión de panel y una credencial de dispositivo de esa instancia mediante la administración existente. Confirmar REST y WSS en el mismo proceso para la correlación de ACK. Mantener el panel y el emulador con sus roles separados.
3. Comprobar primero panel autenticado y un intento en el entorno aislado sin dispositivo. Esperar 503 y ausencia de `movimiento_individual`. Después observar un ciclo con la confirmación de una orden recibida y correlacionar unidad, identificador y código entre respuesta y evento. Ningún ACK sintético se atribuirá al funcionamiento de firmware o hardware.
4. Repetir variaciones aisladas con ACK omitido (504), desconexión (503), ACK fuera de tiempo, duplicado o para otra orden, y STOP durante una orden pendiente. Registrar por separado las trazas REST, WSS y los tiempos. En la rama de seguridad comprobar el bloqueo posterior a una parada incierta.
5. Eliminar las credenciales de prueba según el procedimiento del entorno aislado y documentar la evidencia. La habilitación del modo remoto de 5.3 exige además comprobar el WSS público, la revisión efectiva, el catálogo activo y los permisos del operador.
