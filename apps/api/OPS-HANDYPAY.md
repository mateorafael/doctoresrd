# HandyPay: operaciones (modo test)

Producción corre con `FREE_MODE` activo y `HANDYPAY_MODE=test`. El webhook `POST /billing/handypay/webhook` se monta cuando existe `HANDYPAY_WEBHOOK_SECRET`.

La API corre en un Worker de Cloudflare (ver [docs/hosting-region.md](../../docs/hosting-region.md)), que no ofrece una terminal. Estas utilidades se ejecutan desde una máquina de confianza, con un checkout compilado (`npm run build:api`) y las variables de entorno necesarias en el shell (`DATABASE_URL` y `HANDYPAY_*`). Nunca pegues esas variables en chats, logs ni commits.

- Crear UNA sesión de prueba (médico mensual, dueño sintético `hp-test-doctor-monthly`; rechaza llaves live):
  `node apps/api/dist/handypay/testSessionCli.js`
- Ver qué recibió y verificó producción (eventos, estado de la suscripción de prueba y sus pagos; sin secretos):
  `node apps/api/dist/handypay/testStatusCli.js`
- Forma de cada evento recibido (para resolver A1–A4 en `src/handypay/adapter.ts`): logs con el mensaje `handypay: evento recibido (forma)`.
- HandyPay desactiva un endpoint tras 10 fallos de entrega consecutivos: no dispares eventos mientras la ruta no responda distinto de 404.
