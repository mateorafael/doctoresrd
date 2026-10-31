# Facturación: guía de soporte (1 página)

**Flags**: `BILLING_ENABLED` (API) y `VITE_BILLING_ENABLED` (web). Ambos vienen apagados por defecto, y con el flag apagado las rutas responden 404. Datos en tablas `fact_*`, con importes en centavos enteros.

**Rutas**:
- `/facturacion/*` para el propietario (token del médico, la farmacia o el laboratorio);
- `/auxiliares/portal/facturacion/*` para el personal (cookie `drd_staff`, permisos `fact_*`);
- `/facturacion-admin/*` para administración.

**Errores frecuentes**

| Código | Causa | Solución |
|---|---|---|
| 409 BILLING_NOT_ACTIVE | La entidad no ha activado la facturación | El propietario la activa en Facturación |
| 403 OWNER_ONLY | Un auxiliar intenta anular, emitir una NC, tocar tarifarios o la configuración | Debe hacerlo el propietario |
| 403 (sin código específico) | Al auxiliar le falta el permiso | Asignarlo en Auxiliares → Permisos |
| 404 sobre un ID existente | El recurso pertenece a otra entidad (aislamiento) | Es lo esperado |
| 503 BILLING_UNAVAILABLE | Modo demo, sin base de datos | Normal en demo |
| Comprobante "rechazado" o "en contingencia" | Respuesta de la DGII, o el servicio no disponible | Ver Comprobantes → Alertas. La cola reintenta con backoff; "Reintentar" o "Reemitir" quedan a cargo del propietario |
| Precio "pendiente de configurar" | No hay tarifa vigente | Importar o aplicar el tarifario |
| No llega el correo | Falta `RESEND_API_KEY` o `MAIL_FROM` | Configurar las variables de entorno |

**Jobs** (se lanzan desde la API):
- proyección de encuentros: cada 60 s;
- cola fiscal (patrón outbox): cada 30 s;
- Excel mensual: cada hora; genera el del mes anterior si falta.

**Privacidad.** Los logs y la auditoría llevan solo IDs, estados y montos. La auditoría está encadenada por hash. **Nunca** pidas ni copies en tickets nombres de pacientes, cédulas ni diagnósticos: usa el ID del encuentro o del comprobante.

**Escalar a desarrollo** con:
- la hora (RD);
- el ID de la entidad y el del encuentro o comprobante;
- el código de error;
- el `requestId` de la respuesta.
