# Matriz de pruebas de la etapa 2

Las pruebas unitarias no requieren una cuenta IoT, hardware ni claves. Los casos de REST y WSS externo usan stubs o transportes simulados. Los WAV de prueba son señales sintéticas generadas en memoria.

| Componente | Casos | Herramienta y tipo |
|---|---|---|
| Catálogo y gramática | Once códigos, STOP igual a 11, negaciones, órdenes múltiples, ambigüedad, charla, prompt injection, SQL, rutas y duraciones inválidas. | pytest y Node. |
| Propuestas | Tipos estrictos, JSON inválido, código inexistente, transcripción que altera el movimiento y resultado incongruente con el catálogo de la unidad. | pytest, modelo simulado. |
| Carga de audio | WAV válido justo en ocho segundos, MIME incorrecto, encabezado falso, silencio, exceso de bytes o duración y límite de cuerpo HTTP. | pytest y Node con PCM sintético. |
| Sesión y acceso | Sin Bearer, vehículo fuera de alcance, comando inactivo, rutas exactas al backend y renovación concurrente. | pytest y Node, IoT simulado. |
| Límite y proveedor | CORS, límite por usuario, HTTP 429 de proveedor y timeout 504. | pytest, proveedor simulado. |
| Control | Arranque desarmado, bloqueo remoto, confirmación individual, duplicados, cambio de modo, cancelación, STOP prioritario y descarte de respuestas tardías. | Node, controlador local y transporte simulado. |
| Disponibilidad y navegación | Falla REST, pérdida WSS, aislamiento por vehículo, sin reenvíos y pestañas sin duplicar conexión. | Node, transportes y pestañas simulados. |
| HTML y Uvicorn | Servicio estático real y `GET /health` real en loopback. | HTTP local, sin conexión a proveedores. |
| Navegador | Propuesta «Levanta el brazo por 800 ms», confirmación local, registro de simulación, navegación, ancho móvil sin desbordamiento y bloqueo remoto. | Navegador local, sin sesión ni proveedores. |
| Pruebas externas | Activación de micrófono real, llamadas reales a Gemini y Groq, autenticación IoT en producción y WSS público. | Pendientes. |

## Escucha continua

| Componente | Cobertura | Método |
|---|---|---|
| Activación | Prioridad local, consentimiento, palabra completa, turno combinado o separado y espera sin llamadas a IA. | Node, reconocedor simulado. |
| Captura | RMS y pico, prebuffer, cierre por silencio, WAV, ruido breve, duración máxima y liberación de pista. | Node, PCM sintético y permiso simulado. |
| Conversación | Ventanas, confirmación y cancelación, duplicados, sustitución, pausa durante síntesis y STOP prioritario. | Node, transcripciones y síntesis simuladas. |
| Errores | Invalidación de turnos, cuota, ausencia de reenvío y resultados tardíos. | Node y pruebas IoT simuladas existentes. |
| Catálogo | Nuevos sinónimos, negaciones, ayuda y órdenes múltiples. | pytest, sin proveedores. |
| Interfaz | Consentimiento, cambio de palabra, simulación por texto, pestañas, ancho móvil y remoto bloqueado. | Navegador local, sin acceso al micrófono. |
