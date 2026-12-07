# Arquitectura de integración y seguridad

```mermaid
flowchart LR
    F[Dashboard 5.3] -->|HTTPS · sesión y catálogo| I[API IoT existente]
    F -->|multipart · Bearer · interpretar| A[FastAPI auxiliar]
    A -->|GET me y catálogo del vehículo| I
    A -->|Audio o texto · sin credenciales IoT| P[Gemini o Groq]
    A -->|Propuesta validada| F
    F --> L[Simulación local]
    F -.->|REST autorizado y WSS de panel · futuro| I
    I -.->|Orden y ACK · futuro| D[Dispositivo autenticado]
```

CONTROL continúa comunicándose con sus APIs y dispositivo. La práctica 5.3 es un cliente independiente. Sus tres secciones comparten estado, identidad y la instancia del WSS. En una fase posterior CONTROL y 5.3 compartirán la autorización y el estado del mismo backend. Debe validarse la concurrencia entre operadores y la prioridad real de DETENER sobre la revisión desplegada.

## Contrato propio de interpretación

`POST /voice/interpret` acepta `multipart/form-data` y `Authorization: Bearer <JWT de acceso IoT>`. Campos: `proveedor` (`gemini` o `groq`), `vehiculo_id` entero positivo, `empresa_id` entero opcional y una sola fuente:

| `origen` | Campo de entrada |
|---|---|
| `audio` | `audio`, WAV PCM mono de 16 bits. La grabación del navegador produce ese formato. |
| `texto_prueba` | `texto`, cadena de 1 a 240 caracteres. |

```json
{"valido":true,"transcripcion":"Levanta el brazo","codigo":"SUBIR_BRAZO","duracion_ms":500}
```

El auxiliar comprueba la sesión vigente mediante `GET /api/v1/auth/me` y el permiso por vehículo mediante el GET autenticado del catálogo. Una propuesta solo puede seleccionar un código del enum que aparezca activo y sin duplicados en ese catálogo. Si la entrada es texto de prueba, se coteja el JSON con el texto original. Para audio se valida la transcripción con la gramática permitida. Con Gemini la transcripción proviene del mismo proveedor. La revisión humana de lo transcrito antecede a cualquier confirmación.

La duración de 500–1000 ms sirve para describir y temporizar la simulación. El contrato REST IoT de movimiento solo recibe el número de comando y un origen opcional. La aplicación carece de evidencia de duración física y no añade un campo de duración al POST. Una respuesta HTTP y un evento WSS se registran por separado. La confirmación del dispositivo es un reporte de firmware.

Errores del auxiliar usan `{"error":{"codigo":"…","mensaje":"…"}}`. Se aplican 401 para sesión, 403 para recursos o permisos, 413 para tamaño, 415 para el formato, 422 para entrada o instrucción, 429 para límites, 502 para resultados externos inválidos, 503 para proveedor sin acceso y 504 para timeout. El cuerpo HTTP tiene un límite de 2 MB más un margen fijo para multipart. El archivo de audio tiene un tope estricto de 2 000 000 bytes y ocho segundos por conteo de frames PCM. La validación de señal rechaza silencio de baja energía. El ruido no se clasifica por energía como voz válida. Para aceptar una propuesta aún se requiere una instrucción exacta del catálogo.

## Frases de prueba

| Código | Nombre | Ejemplo |
|---:|---|---|
| 1 | AVANZAR | Avanza. |
| 2 | RETROCEDER | Ve hacia atrás. |
| 3 | GIRAR_IZQUIERDA | Gira a la izquierda. |
| 4 | GIRAR_DERECHA | Gira a la derecha. |
| 5 | SUBIR_BRAZO | Levanta el brazo. |
| 6 | BAJAR_BRAZO | Baja el brazo. |
| 7 | ABRIR_PALA | Abre la pala. |
| 8 | CERRAR_PALA | Cierra la pala. |
| 9 | LUZ | Enciende la luz. |
| 10 | SONIDO | Toca la bocina. |
| 11 | DETENER | Detente. |

La gramática es deliberadamente acotada y admite variantes explícitas listadas en el catálogo de referencia. También admite «por 800 ms», «durante medio segundo» y «durante un segundo». Rechaza frases múltiples, negaciones, duraciones fuera del rango y texto con acciones ajenas, incluso cuando el modelo propone un código válido.

## Checklist de seguridad

- [x] Inicio desarmado y modo local predeterminado. Simulación sin POST de movimiento.
- [x] Una propuesta vigente, confirmación explícita y DETENER independiente de IA.
- [x] Invalida propuestas por cambio de modo, ocultamiento, cancelación y fallos. Ignora respuestas tardías. Sin reenvío automático.
- [x] Un WSS de panel como máximo y filtro por vehículo. Los mensajes de simulación aparecen como **Simulación** en el registro.
- [x] Tokens en memoria. Las claves de proveedor se quedan en el auxiliar. CORS limitado y respuestas de interpretación sin caché.
- [x] Límites aplicados al cuerpo, audio, duración, proveedor y frecuencia por usuario. La carga se descarta al terminar la solicitud.
- [ ] Acreditar contrato público WSS, revisión del despliegue y catálogo activo del vehículo 1.
- [ ] Ejecutar una prueba separada con sesión IoT autorizada, micrófono real y cada proveedor. Verificar el reporte de ACK y el STOP en infraestructura aislada.
