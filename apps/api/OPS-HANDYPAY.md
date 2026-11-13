# HandyPay: operaciones (modo test)

Producción corre con `FREE_MODE` activo y `HANDYPAY_MODE=test`. El webhook `POST /billing/handypay/webhook` se monta cuando existe `HANDYPAY_WEBHOOK_SECRET`.

- Crear UNA sesión de prueba (médico mensual, dueño sintético `hp-test-doctor-monthly`; rechaza llaves live):
  `insta compute exec api -- node apps/api/dist/handypay/testSessionCli.js`
- Ver qué recibió y verificó producción (eventos, estado de la suscripción de prueba y sus pagos; sin secretos):
  `insta compute exec api -- node apps/api/dist/handypay/testStatusCli.js`
- Forma de cada evento recibido (para resolver A1–A4 en `src/handypay/adapter.ts`): logs con el mensaje `handypay: evento recibido (forma)`.
- HandyPay desactiva un endpoint tras 10 fallos de entrega consecutivos: no dispares eventos mientras la ruta no responda distinto de 404.
