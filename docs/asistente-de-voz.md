# Asistente de voz

Control inicia en **Local / Desarmado**. El modo remoto, el requisito de ACK y la confirmación individual se conservan.

## Prueba con voz real

1. Inicia ambos servidores según el [README](../README.md). En Control, marca **Permitir el micrófono para esta sesión**.
2. En **Administración → Voz y activación**, selecciona tu micrófono y aplica los ajustes. Pulsa **Probar señal**, di una frase y guarda silencio. Verás el formato, la duración y el tamaño del WAV y podrás reproducirlo. La prueba no contacta a los proveedores.
3. Regresa a Control, pulsa **Iniciar asistente** y di «Excavadora». Después de «Te escucho», di «Levanta un poco el brazo». También puedes decir «Excavadora, avanza un poco» en una sola frase.
4. Espera a que termine la pregunta. Di «Sí, confirmar» o «Cancelar» dentro de diez segundos, o usa el botón. El asistente vuelve a esperar otra activación. «Excavadora, ¿qué puedes hacer?» muestra la ayuda.
5. Di «Detente», «Alto», «Stop» o «Detener» con el reconocimiento activo. Durante la síntesis y en el modo manual utiliza **DETENER**. El diagnóstico de control informa una parada simulada como simulación.
6. Para usar Gemini o Groq, inicia sesión IoT con acceso al catálogo y selecciona el proveedor configurado. Sin sesión, el reconocimiento continuo puede alimentar el intérprete local de texto. La captura manual de voz para obtener una propuesta de IA sí requiere sesión. **Texto de prueba** funciona en local sin sesión.

Si el navegador no tiene reconocimiento local de voz, autoriza por separado su servicio de reconocimiento o usa **Captura manual con final automático**. En ese modo, pulsa **Capturar una frase**, habla, espera a que el silencio cierre el fragmento y confirma con el botón. La configuración queda en la página durante la sesión.

## Arquitectura y privacidad

- **AudioManager** abre una única entrada Web Audio, pide reanudar el contexto en el clic inicial y monitorea si llegan muestras. **AudioWorklet** entrega bloques PCM cada ~20 ms. La onda proviene del analizador y RMS, pico y ruido de las muestras reales.
- **VoiceActivity** calibra el ruido en unos 300 ms, usa un umbral adaptativo y conserva aproximadamente 200 ms de audio previo al inicio de una captura. El cierre por silencio es de 900 ms por defecto, ajustable de 700 a 1200 ms. Descarta silencio, golpes breves y segmentos que llegaron al máximo sin cierre. El WAV usa la frecuencia de muestreo del contexto, PCM mono de 16 bits y límites de ocho segundos y 2 MB.
- **WakeWordManager** usa Web Speech y exige una coincidencia completa al inicio de la frase. Prefiere `processLocally` cuando el navegador informa que `es-MX` está disponible. Intenta reutilizar la pista seleccionada, aunque implementaciones antiguas pueden usar la entrada predeterminada.
- **Conversation** controla los turnos, abre una ventana de instrucción de siete segundos y caduca la propuesta diez segundos después de la pregunta. Con palabra de activación y comando juntos envía texto sin la palabra clave. Con activación separada puede usar un WAV temporalmente asociado al reconocimiento y coteja el código y la duración devueltos contra el transcript del navegador.
- **AssistantSpeech** selecciona una voz española con preferencia por `es-MX`. Pausa el reconocimiento durante la respuesta y descarta resultados de instancias anteriores. DETENER manual sigue disponible. El **CommandController** conserva las decisiones de confirmación y control.
- FastAPI mantiene `POST /voice/interpret`, JWT, catálogo activo, `multipart` y JSON validado. Los sinónimos se comparten con el intérprete local. Gemini conserva la entrada multimodal y Groq Whisper más chat. La ayuda, confirmación, cancelación y STOP verbal se aíslan de los proveedores.

La espera nunca llama a Gemini ni Groq. El servicio de reconocimiento del navegador sí puede recibir el audio de espera cuando se autoriza su uso. La muestra de diagnóstico y hasta treinta mensajes se mantienen en memoria de la página. Puedes borrar la muestra o el chat desde la interfaz. Al perder visibilidad se libera el micrófono y se invalidan las propuestas.

## Diagnóstico y compatibilidad

| Síntoma | Comprobación |
|---|---|
| Permiso denegado | Revisar permisos del sitio y del sistema. Abrir localhost o HTTPS. |
| Entrada activa con onda plana | Revisar RMS y pico en Monitoreo. El cliente diferencia un contexto suspendido, ausencia de bloques PCM y bloques de señal muy baja. Comprobar dispositivo y mute del sistema. |
| WAV local válido sin propuesta | Revisar el error de sesión, catálogo, proveedor, MIME, timeout o cuota. La interfaz separa transcripción del navegador y propuesta validada. |
| Reconocimiento continuo ausente o interrumpido | Usar captura manual con cierre automático o texto. Después de perder visibilidad se requiere volver a iniciar explícitamente. |

La versión anterior iniciaba el temporizador antes de comprobar que el contexto estuviera activo. La gráfica dependía de un `resume()` completado y la transcripción solo aparecía si el resultado se convertía en propuesta. El código permitía mostrar duración sin acreditar señal. La causa en tu entrada física concreta requiere una prueba con audio auténtico.

- **Chrome de escritorio** es el primer candidato. El reconocimiento en dispositivo depende de la versión, las políticas y los recursos de idioma instalados. La aplicación consulta la disponibilidad del recurso. [Chrome para desarrolladores](https://developer.chrome.com/release-notes/139).
- **Safari en macOS/iOS** usa el motor de Siri cuando está habilitado. La continuidad y la reanudación varían por versión. La captura manual con VAD sirve como respaldo. [WebKit](https://webkit.org/blog/11648/new-webkit-features-in-safari-14-1/).
- **Edge, Firefox, Android y navegadores integrados** se comprueban en ejecución. La existencia del constructor de Web Speech no certifica que la entrada elegida, la continuidad o el reconocimiento local funcionen. [Especificación de Web Speech](https://wicg.github.io/speech-api/#speechreco-section).

Las pruebas automatizadas usaron PCM sintético, transcripciones y motores simulados. En navegador se verificaron el requisito de consentimiento, el cambio de palabra, la simulación por texto, las pestañas, el ancho móvil y el bloqueo remoto. Quedan pendientes micrófono y voz auténticos, llamadas a proveedores con sesión real y WSS público.
