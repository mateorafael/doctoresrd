# Cobros con HandyPay

Estado: el código está desplegado pero **apagado** en producción. `BILLING_MODE` no está definido y `FREE_MODE=1` sigue activo. Con `FREE_MODE` activo no hay checkout (409 `FREE_MODE`), ni suspensión, ni conciliación. AZUL sigue en el código y solo se activa con `BILLING_MODE=azul` (ver [`facturacion/azul.md`](facturacion/azul.md)).

El billing web **nunca llama a la DGII ni emite e-CF**. Los recibos son internos y no fiscales (`DRD-R-…`, notas de crédito `DRD-NC-…`).

## Precios (US$ fijos, ITBIS 18 % incluido)

Las constantes están en `packages/shared/src/business.ts`. Cambiar un precio es cambiar una línea.

| Concepto | Mensual | Anual | Constante |
|---|---|---|---|
| Plan médico | US$60.00 (50.85 + 9.15 ITBIS) | US$648.00 (549.15 + 98.85 ITBIS) | `HP_DOCTOR_MONTHLY_CENTS`, `HP_DOCTOR_ANNUAL_CENTS` |
| Auxiliar (cada uno) | US$11.80 (10.00 + 1.80) | US$127.44 (108.00 + 19.44) | `HP_AUXILIAR_MONTHLY_CENTS`, `HP_AUXILIAR_ANNUAL_CENTS` |
| Institución | n × auxiliar | n × auxiliar | — |

- El plan anual se oculta con `HP_ANNUAL_ENABLED = false`.
- No hay cargos por uso ni excedentes. Los auxiliares se cobran por cantidad (`quantity`) de la suscripción.

### Equivalente de referencia en RD$ (Ley 358-05 art. 87; Decreto 236-08 art. 38)

- Junto a cada precio en US$ (en /precios, en Mi plan y en el resumen previo al pago del registro y de Mi plan) se muestra `≈ RD$3,780 (tasa BCRD del 10/11/2026)`. En inglés: `≈ RD$3,780 (BCRD rate of Nov 10, 2026)`.
- Debajo va una aclaración: los montos en RD$ son **solo una referencia** y el cobro se hace en US$.
- La tasa y la fecha salen del mismo almacén que usaba la cotización AZUL: `/admin/pagos` → "tasa" (`PUT /admin/azul/pricing`), o `USD_DOP_RATE` junto con `USD_DOP_RATE_DATE`.
- `GET /billing/pricing` publica `rateSource` (`admin` | `env` | `default`) y `rateSet`.
  - Si `rateSet` es false (solo existe el valor de respaldo del código) o la API es anterior y no trae el campo, la web **oculta** el equivalente. Nunca inventa una tasa.
- El equivalente se redondea al peso (US$ × tasa).
- En el resumen, el ITBIS va en una línea aparte: precio sin ITBIS, ITBIS (18 %) y total. Los desgloses son exactos (`HP_ITBIS_SPLITS`).

## Modelo

- **Una suscripción HandyPay por línea.** El checkout inline de HandyPay admite un solo precio con cantidad.
  - Médico: línea `plan` (×1). Si tiene auxiliares, una segunda línea `seats` (×n), con el mismo intervalo que el plan.
  - Institución: solo la línea `seats` (×n). Si n = 0, no se cobra.
- Se reutilizan las tablas `azul_subscriptions` y `azul_payments`, con `provider='handypay'` y las columnas `hp_*`. Por eso la suspensión (402 en escrituras), la sincronización legada, el admin y los recibos funcionan igual.
- **Los webhooks son la fuente de verdad.** El cron horario solo concilia con `GET /subscriptions/:id`:
  - reprocesa eventos que llegaron antes del enlace;
  - suspende cuando vence la gracia;
  - ajusta la cantidad de auxiliares.
  
  Nunca cobra.
- Cambio de auxiliares: `PATCH /subscriptions/:id/quantity` con `proration_behavior: "none"`. La nueva cantidad se factura en la siguiente renovación.

## Variables de entorno (API)

| Variable | Valor |
|---|---|
| `BILLING_MODE` | `handypay` (sin definir = apagado; `azul` = pasarela latente) |
| `HANDYPAY_API_KEY` | `hp_test_…` o `hp_live_…`. El modo se deduce del prefijo. |
| `HANDYPAY_WEBHOOK_SECRET` | Secreto de firma del endpoint (lo da HandyPay al registrar el webhook) |
| `HANDYPAY_MODE` | `test` (por defecto) o `live`. Con `test` se **rechaza** una llave `hp_live_` (`HANDYPAY_LIVE_KEY_IN_TEST_MODE`). |
| `FRONTEND_URL` | `https://www.doctoresrd.com` (URLs de éxito y cancelación) |
| `PUBLIC_API_URL` | `https://api.doctoresrd.com` (se usa para mostrar la URL del webhook en el admin) |
| `FREE_MODE` | Debe ser `0` para que haya checkout. **En producción sigue en `1`.** |

Si falta configuración, la API no falla: queda en estado "no configurado". El checkout responde 503 y el webhook responde 503 sin secreto. `GET /admin/handypay` muestra `mode`, `keyMode`, `problems` (solo nombres, nunca valores), `checkoutReady`, `freeMode`, `webhookUrl` y `events`.

## Webhook

- URL a registrar en HandyPay: **`https://api.doctoresrd.com/billing/handypay/webhook`** (POST).
- Eventos:
  - `checkout.session.completed`
  - `checkout.session.expired`
  - `invoice.paid`
  - `invoice.payment_failed`
  - `customer.subscription.created`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `charge.refunded`
- Seguridad:
  - Se usa el cuerpo crudo (`express.raw`, 1 MB).
  - La firma `X-HandyPay-Signature: sha256=<hex HMAC-SHA256(cuerpo)>` se compara en tiempo constante. Firma inválida → 401.
- Protección contra repetición. La firma no lleva marca de tiempo, por eso:
  - cada evento se procesa una sola vez por `id` (tabla `handypay_webhook_events`);
  - se rechazan eventos con `created` > 5 min en el futuro;
  - por cada línea solo se aplican cambios de estado con `created` ≥ al último aplicado (orden fuera de secuencia).
- El endpoint se monta antes del middleware de cookies y CSRF y responde rápido (HandyPay exige < 10 s y desactiva el endpoint tras 10 fallos seguidos). Un error interno → 500, y HandyPay reintenta.

| Evento | Efecto |
|---|---|
| `checkout.session.completed` | Enlaza la suscripción HandyPay con la línea. Si ya había otra activa, cancela la duplicada al fin del periodo y registra una alerta. |
| `invoice.paid` | Registra el pago (`HP-<invoice>`, USD, neto + ITBIS), emite el recibo interno `DRD-R-…`, marca la suscripción como `active` y ejecuta `syncLegacyCache`. |
| `invoice.payment_failed` | Pasa a `past_due` y envía el correo de cobro. Tras 7 días de gracia pasa a `suspended`: solo lectura, 402 al escribir. |
| `customer.subscription.updated` | Estado y cantidad de la línea, y `cancel_at_period_end`. |
| `customer.subscription.deleted` | Pasa a `canceled`, o a `suspended` si estaba en mora. |
| `charge.refunded` | Registra el reembolso (`HPR-…`), emite la nota de crédito `DRD-NC-…` y marca el pago original. |

## Acciones

- Médico, en `/billing/handypay`: `GET /`, `POST /checkout`, `/cancel`, `/resume`, `/portal` y `/seats`.
- Institución, en `/instituciones/pagos/handypay`: las mismas rutas.
- Admin, en `/admin/handypay`: `GET /`, `GET /events/:id` y `POST /payments/:id/refund`.
  - El reembolso no quita el acceso. Para cortarlo, hay que cancelar la suscripción.
  - Un resultado incierto queda como `REFUND_UNCERTAIN` y se concilia a mano.

## Prueba de humo en modo test

Hacerla **solo en local o staging, nunca en producción** (allí `FREE_MODE=1`).

1. Variables: `BILLING_MODE=handypay`, `FREE_MODE=0`, `HANDYPAY_MODE=test`, `HANDYPAY_API_KEY=hp_test_…`, `HANDYPAY_WEBHOOK_SECRET=…`, `FRONTEND_URL` y `PUBLIC_API_URL` del entorno.
2. Registrar el webhook de ese entorno con los 8 eventos. Verificar en `/admin/handypay` que `checkoutReady=true` y que `problems` está vacío.
3. Como médico de prueba: Mi plan → Pagar mensual. En el checkout de HandyPay, usar la tarjeta `4242 4242 4242 4242`, cualquier fecha futura y cualquier CVC.
4. Esperar:
   - `checkout.session.completed` e `invoice.paid` → estado `active`;
   - un pago de US$60.00 (50.85 + 9.15) con recibo `DRD-R-…`;
   - el correo de confirmación.
5. Agregar un auxiliar → `POST /billing/handypay/seats` → segundo checkout (US$11.80 × 1).
6. Cancelar → `cancel_at_period_end=true`. Reanudar → `false`. Abrir el portal.
7. Reembolso desde el admin → `charge.refunded` → nota de crédito `DRD-NC-…`.
8. Repetir un evento desde el panel de HandyPay → `duplicate: true` y sin efectos.

## Ambigüedades de la documentación de HandyPay

Están aisladas en `apps/api/src/handypay/adapter.ts`. Hay que confirmarlas con eventos reales del modo test.

- **A1**: el objeto del evento, ¿viene en `data` o en `data.object`? Se aceptan ambos.
- **A2**: dónde se repiten los `metadata` de la sesión en `invoice.*` y `customer.subscription.*`. Se buscan en varios lugares. Si no aparecen, se casa por id de suscripción, y el evento queda pendiente hasta el enlace.
- **A3**: el periodo pagado (`lines.data[0].period.end` o `period_end`) y sus unidades (segundos o ms).
- **A4**: la referencia del cobro para reembolsos y para `charge.refunded` (`payment_intent`).
- **A5**: la forma de la respuesta de `POST /subscription-sessions` y de `GET /subscriptions/:id`.
- **A6**: los montos en centavos y la moneda en minúsculas.

## Pendiente antes de cobrar en producción

- Actualizar los textos legales: Cláusulas de precios v1.2 (`PRICING_CLAUSES_MD_RAW`) y la política de seguridad de pagos. Todavía dicen US$45, RD$ y AZUL. Hace falta una v1.3 aprobada, porque cambiar el texto cambia el hash de aceptación.
- Cuenta HandyPay, llaves live, secreto del webhook y prueba de humo en staging.
- Activar con `BILLING_MODE=handypay` y `FREE_MODE=0` es una decisión explícita del dueño.
