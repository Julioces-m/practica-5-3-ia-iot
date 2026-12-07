# Instalación local y proveedores

## Entorno

Se instaló el entorno independiente en `backend/.venv` con Python 3.14.7 en Windows. FastAPI, Uvicorn, Pydantic, HTTPX, python-multipart, python-dotenv, google-genai, groq y pytest se instalan desde `backend/requirements.txt`. El frontend es estático y Node.js se usa para probarlo. Bootstrap 5.3.3 se obtiene por CDN con verificación de integridad.

1. Seguir los comandos del [README](../README.md) y usar `127.0.0.1:5500` o `localhost:5500` para abrir el sitio. Un teléfono puede acceder en la publicación futura con HTTPS. Los navegadores requieren un contexto seguro para el micrófono.
2. En `backend`, copiar `.env.example` a `.env`. Ese archivo queda excluido de Git. Configurar solo los proveedores que se vayan a utilizar.
3. Iniciar el auxiliar y verificar `GET http://127.0.0.1:8001/health`. `proveedores_configurados` indica presencia de clave y modelo. La validez de la clave y el acceso al modelo se comprueban al intentar una interpretación autorizada.
4. En **Administración**, comprobar las URL de API y auxiliar e iniciar sesión con una cuenta IoT que tenga acceso de lectura al catálogo del vehículo. En **Control**, grabar una instrucción o marcar la casilla para enviar el texto de prueba al proveedor. Mantener el modo local para simular su confirmación.

## Gemini

1. Entrar a Google AI Studio, elegir un proyecto apto para el plan gratuito y abrir **Get API key**. Crear o seleccionar una clave para Gemini API sin activar la facturación.
2. Colocar la clave en `GEMINI_API_KEY` solo en el auxiliar. Seleccionar `GEMINI_MODEL=gemini-3.5-flash-lite` si figura disponible para el proyecto. El modelo admite audio y salidas estructuradas y la tabla oficial muestra un nivel gratuito para la API estándar. Consultar [Google AI Studio](https://aistudio.google.com/api-keys), [modelo](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) y [precios](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite).

## Groq

1. Entrar a GroqCloud Console, permanecer en Free Plan y crear una clave en **API Keys**. Revisar el acceso a los modelos y las cuotas en la consola.
2. Colocar la clave en `GROQ_API_KEY`. Dejar `GROQ_STT_MODEL=whisper-large-v3-turbo` para la transcripción en español y seleccionar `GROQ_CHAT_MODEL=openai/gpt-oss-20b` para interpretar en modo JSON, si ambos están disponibles para la cuenta. Consultar [API Keys](https://console.groq.com/keys), [límites del plan gratuito](https://console.groq.com/docs/rate-limits), [transcripción](https://console.groq.com/docs/speech-to-text) y [salida JSON](https://console.groq.com/docs/structured-outputs).

Los planes, cuotas y modelos pueden variar por cuenta, proyecto y región. El auxiliar informa cuota agotada, timeout o acceso al modelo no disponible y conserva el mismo proveedor. Los proveedores reciben el audio o texto necesario para interpretar. Enviar únicamente frases de prueba aptas para compartir con ese servicio.

## Variables

| Variable | Uso |
|---|---|
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Pendientes si se utiliza Gemini. |
| `GROQ_API_KEY`, `GROQ_CHAT_MODEL` | Pendientes si se utiliza Groq. |
| `GROQ_STT_MODEL` | `whisper-large-v3-turbo` por omisión. |
| `IOT_API_BASE` | Origen HTTPS confiable al que el auxiliar presenta el Bearer para validar el acceso. |
| `IOT_TIMEOUT_SECONDS` | Tiempo de espera por consulta IoT, 5 s por omisión. |
| `AI_TIMEOUT_SECONDS` | Presupuesto total de una interpretación, 15 s por omisión. |
| `AI_REQUESTS_PER_MINUTE` | 6 intentos por usuario por minuto, en memoria por proceso. |
| `CORS_ORIGINS` | Subconjunto de los dos orígenes locales de puerto 5500 y `https://julioces-m.github.io`. |
