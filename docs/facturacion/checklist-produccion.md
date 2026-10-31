# Facturación: checklist de producción

Mientras estos pasos no estén completos, deja `BILLING_ENABLED` y `VITE_BILLING_ENABLED` apagados. Con el flag apagado, la app se comporta igual que antes.

## Pasos manuales (los hace una persona)
1. **Alta como emisor electrónico en la DGII.** El titular de cada entidad (RNC) completa el proceso de certificación de e-CF en la Oficina Virtual (set de pruebas, simulación y declaración jurada) y solicita las secuencias e-NCF autorizadas.
2. **Certificado digital** de firma (persona física o jurídica, emitido por una entidad autorizada por INDOTEL). Se guarda solo como secreto del servidor y nunca se sube al repositorio. Hay que registrar la fecha de vencimiento.
3. **Credenciales de producción**:
   - endpoints e-CF de producción de la DGII (y precertificación para pruebas);
   - `RESEND_API_KEY` y `MAIL_FROM` con un dominio verificado en Resend;
   - `FIELD_ENCRYPTION_KEY` (64 caracteres hexadecimales).

   Las secuencias se cargan en **Configuración → Secuencias**.
4. **Tarifarios reales.** Importa el tarifario vigente de cada ARS y plan (CSV/Excel) y revisa las filas marcadas antes de aplicarlo. Registra el código de prestador de cada ARS. No se usan precios inventados.
5. **Validación con un contador**: tipos de e-CF por caso (paciente 32, ARS 31, nota de crédito 34, según la configuración actual), tratamiento del ITBIS (hoy todo es exento), redondeos y columnas del reporte de ventas (607).
6. **Manuales de cada ARS**: formato de reclamación, adjuntos obligatorios, plazos y canal de envío. Ajusta las plantillas en **Reclamaciones → Plantillas**.
7. **Prueba piloto** con una entidad: un mes completo. Concilia el Dashboard, el Excel y lo aceptado en la DGII antes de abrir al resto.

## Técnico
- Aplica las migraciones (`prisma migrate deploy`). Cada una tiene su reversión en `prisma/down/`.
- Activa los flags en la API y en la web, y luego reinicia. Al arrancar se ejecutan los jobs de proyección, la cola fiscal y el Excel mensual.
- Monitoreo:
  - `api.doctoresrd.com/health`;
  - alertas de comprobantes rechazados o en contingencia (**Comprobantes → Alertas**);
  - aparición del Excel mensual el día 1.
- Copia de seguridad de la base antes de activar.
- Para revertir: apaga los flags. Los datos `fact_*` se conservan.
