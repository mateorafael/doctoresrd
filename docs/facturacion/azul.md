# Cobros con AZUL

Estado: **latente**. La pasarela vigente es HandyPay (ver [`docs/billing-handypay.md`](../billing-handypay.md)). El código AZUL se conserva y solo se activa con `BILLING_MODE=azul`. En producción `BILLING_MODE` no está definido y `FREE_MODE=1` sigue activo.

## Flujo
1. Primer cobro: Payment Page de AZUL (formulario POST desde el navegador, `SaveToDataVault=1`). El AuthHash es HMAC-SHA512 (cadena UTF-16LE, llave UTF-8). La respuesta se verifica en el servidor (`/billing/azul/return/:result`). Guardamos solo el token DataVault, los últimos 4 dígitos, la marca, el vencimiento y el estado. Nunca guardamos PAN ni CVV.
2. Renovación: ciclo horario `runBillingCycle` (lo dispara la alarma horaria del Durable Object de la API). Venta con token (`MerchantInitiatedIndicator=1`). El OrderNumber es idempotente (`R{sub}{fecha}{intento}`). Si el resultado es incierto, se consulta con VerifyPayment.
3. Precio: médico US$45 + n×US$10; institución n×US$10 (si n=0, no se cobra). n = auxiliares activos al cierre del ciclo. Mensual o anual. Se convierte a RD$ con la tasa fijada por admin y se suma ITBIS.
4. Cobro fallido: reintentos los días 1, 3 y 7, con correo y enlace para pagar con otra tarjeta. Estado `past_due`, luego `suspended`. Un médico suspendido conserva lectura y exportación; crear o editar responde 402.
5. Cancelación: acceso hasta fin de periodo; después se borra el token en AZUL.
6. Admin (`/admin/pagos`): ver suscripciones y pagos, registrar pagos de Link de Pagos, reembolsar (con acuse interno no fiscal) y fijar la tasa.
7. Recibos: siempre internos y no fiscales (`DRD-R-…` / `DRD-NC-…`), independientemente de la configuración. El billing web nunca llama DGII ni crea comprobantes e-CF. La emisión fiscal corresponde a la app de escritorio. Los intentos de reembolso inciertos requieren conciliación; no se reenvían automáticamente.

## Variables (ver apps/api/.env.example)
`BILLING_MODE=azul`, `AZUL_ENV`, `AZUL_MERCHANT_ID`, `AZUL_MERCHANT_NAME`, `AZUL_MERCHANT_TYPE`, `AZUL_AUTH_KEY`, `AZUL_AUTH1`, `AZUL_AUTH2`, `AZUL_CERT_PATH`, `AZUL_KEY_PATH`, `AZUL_RETURN_BASE_URL`, `DRD_ECF_ENABLED`, `PUBLIC_RNC`.

URLs de retorno a registrar en AZUL: `https://api.doctoresrd.com/billing/azul/return/approved|declined|cancel`.
