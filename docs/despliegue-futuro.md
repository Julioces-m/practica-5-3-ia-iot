# Guía de despliegue futuro

Esta guía requiere una autorización posterior. No se han creado recursos, ejecutado el workflow ni publicado archivos.

## FastAPI en EC2

1. Seleccionar la instancia autorizada y un nombre DNS para el auxiliar. Revisar compatibilidad de la versión de Python y el costo de la instancia antes de aprovisionar.
2. Copiar el proyecto a un directorio independiente de CONTROL. Para el servidor son necesarios `backend/` y `frontend/assets/catalogo.json`, que el auxiliar usa como referencia de protocolo. Crear un entorno virtual propio, instalar `backend/requirements.txt` y cargar la configuración en un archivo de entorno accesible solo por la cuenta del servicio.
3. Servir Uvicorn como servicio de esa cuenta y enlazarlo a loopback, por ejemplo `python -m uvicorn main:app --host 127.0.0.1 --port 8001 --no-access-log` desde `backend/`. Mantener un único proceso mientras el contador de solicitudes por usuario resida en memoria. Asegurar reinicio del servicio y gestionar sus logs sin cuerpos o encabezados de autorización.
4. Terminar TLS en el proxy HTTPS autorizado y pasar las solicitudes al puerto local. Reservar puerto 443 para acceso público y limitar administración a la red autorizada. Evitar exposición directa de 8001. Alinear el límite del cuerpo del proxy con 2 010 000 bytes y permitir al menos el tiempo total de comprobación y de interpretación.
5. Verificar certificado, `GET /health`, CORS para el origen de Pages y respuestas 401/413/429/504 según la matriz. Configurar el origen HTTPS nuevo en **Administración** del frontend. La API IoT, su WebSocket y RDS conservan su despliegue existente.

## GitHub Pages

El workflow [pages.yml](../.github/workflows/pages.yml) está preparado con activación manual `workflow_dispatch`, un artefacto que contiene exclusivamente `frontend/` y un único trabajo de publicación con los permisos de Pages. Una vez autorizada esta etapa, seleccionar **GitHub Actions** en la fuente de publicación de Pages y lanzar manualmente el workflow en la revisión aprobada. Comprobar después carga de módulos, favicon, pestañas y flujo de simulación en el subdirectorio del repositorio. La publicación de Pages no publica el auxiliar ni habilita el control remoto.

Referencias: [fuente de publicación de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
