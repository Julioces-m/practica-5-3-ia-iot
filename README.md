# Práctica 5.3 · Control por voz de la excavadora IoT

Dashboard independiente en español con simulación local, interpretación de voz con FastAPI y diagnóstico de la API IoT. Arranca en **LOCAL / DESARMADO**. La interpretación produce una propuesta y la confirmación es individual. **DETENER** funciona sin consultar al proveedor de IA.

## Inicio rápido

Desde la raíz del proyecto, inicia el frontend en una terminal:

```powershell
python -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Abre [el dashboard local](http://localhost:5500/). Usa el nombre `localhost` en el navegador porque el puente IoT acepta ese origen y rechaza `http://127.0.0.1:5500`. Para conversar, marca el consentimiento, pulsa **Iniciar asistente** y di «Excavadora, levanta un poco el brazo». Espera la pregunta del asistente antes de decir «Confirmar» o «Cancelar». Consulta la [guía de voz y micrófono](docs/asistente-de-voz.md) para usar la prueba de señal y el respaldo manual.

Escribe «Levanta el brazo por 800 ms» en **Texto de prueba**, interpreta y confirma para simular el comando 5. El analizador de texto local funciona sin cuenta ni proveedor.

Para iniciar el auxiliar en otra terminal:

```powershell
Set-Location backend
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt
.venv/Scripts/python.exe -m uvicorn main:app --host 127.0.0.1 --port 8001 --no-access-log
```

Si ya existe `.venv`, utiliza su ejecutable. La voz y el texto enviado al proveedor requieren una sesión IoT autorizada y un proveedor configurado. La [guía de instalación y claves](docs/instalacion-y-proveedores.md) indica cómo configurarlo.

## Pruebas

Desde la raíz:

```powershell
backend/.venv/Scripts/python.exe -m pytest -q tests/backend
node --test tests/frontend/*.test.mjs
```

## Alcance y documentación

- [Contratos del backend existente](docs/contratos-api.md) y [evidencia de la auditoría](docs/diagnostico-infraestructura.md).
- [Arquitectura, frases y checklist de seguridad](docs/arquitectura-y-seguridad.md).
- [Matriz de pruebas](docs/matriz-pruebas.md).
- [Asistente de voz, diagnóstico y compatibilidad](docs/asistente-de-voz.md).
- [Integración remota, preflight y servicio Ubuntu](docs/integracion-remota.md).
- [Despliegue futuro en EC2 y GitHub Pages](docs/despliegue-futuro.md).
- [Plan para una prueba posterior con dispositivo virtual](docs/prueba-futura-dispositivo-virtual.md).

El monitoreo WSS del vehículo 1 se inicia con la sesión IoT. La actuación remota sigue bloqueada hasta confirmar el catálogo activo, el protocolo desplegado y una prueba aislada con ACK. En una página HTTPS, configura la URL HTTPS verificada del auxiliar en Administración para usar voz con Gemini o Groq.
