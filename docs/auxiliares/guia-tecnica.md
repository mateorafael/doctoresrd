# Guía técnica: Auxiliares (B1–B5)

## Bandera y variables de entorno
- **Bandera:** `AUXILIARES_ENABLED`. Si está apagada, ninguna ruta `/auxiliares*` existe (404) y `/admin/auxiliares*` no se monta.
- **Secretos:** solo en variables de entorno. Son las claves de cifrado de campos y del índice ciego (B1/B2). Nunca deben aparecer en registros.
- **`AUX_RETENTION_MONTHS`:** de 1 a 12; por defecto, 12. Fija cuánto tiempo pasa desde la última revocación hasta la anonimización.

## Revocación (B5)
- `GET /auxiliares/staff/:id/pending`: devuelve los documentos sin firmar (solo IDs, tipo y estado).
- `POST /auxiliares/staff/:id/revoke`: pide `{ confirm: true, reassignTo?: "owner" | membershipId, notifyStaff?: boolean }` y el encabezado `x-drd-reauth`, que se obtiene con `POST /auxiliares/reauth`.
  - Si hay pendientes y falta `reassignTo`, responde `409 PENDING_ITEMS`.
  - Cierra las sesiones del acceso, invalida las invitaciones e inactiva sus firmantes.
  - Si era el último acceso de la persona, cierra todas sus sesiones y fija `deactivatedAt`. La activación de una invitación nueva lo limpia.

## Comandos de la administración de la plataforma (requireAdminAuth y auditados)
- `POST /admin/auxiliares/anonymization/sweep { dryRun? }`: el mismo barrido corre cada 24 h en el proceso del API.
- `POST /admin/auxiliares/staff/:id/anonymize { confirm: true }`: se rechaza si la persona tiene accesos no revocados.
  - **Se anonimiza:** correo (pasa a `anon-<id>@anonimizado.invalid`), foto, contraseña, 2FA y códigos de recuperación.
  - **Se conserva:** nombres y cédula cifrada (la vista muestra la cédula enmascarada), para la auditoría.
  - El modelo de auxiliar no tiene teléfono.
- `POST /admin/auxiliares/owner-recovery/:type/:id { ticket, identityVerified: true }`.

## Procedimiento de recuperación manual de la cuenta del titular
1. Soporte abre un caso y obtiene su referencia (`ticket`, de 3 a 40 caracteres alfanuméricos o guiones, sin texto libre).
2. Soporte verifica la identidad del titular fuera de la plataforma. Si no puede verificarla, no continúa.
3. Un administrador ejecuta `owner-recovery` con `identityVerified: true`. El sistema hace lo siguiente:
   - sube `sessionVersion`, lo que cierra todas las sesiones;
   - envía el enlace de restablecimiento de un solo uso solo al correo registrado, nunca a la administración;
   - notifica a la entidad;
   - registra `owner.recovery` en la cadena de la entidad.
4. El titular crea una contraseña nueva. Hasta entonces no puede entrar con la anterior.
5. Si el correo registrado ya no es válido, el cambio de correo se hace con el flujo de administración de usuarios existente, también con un caso abierto.

## Auditoría
La cadena de auditoría está encadenada por hash, con una cadena por entidad. `npm run audit:verify` (o `verifyAudit()`) debe dar `ok` en todas las cadenas. Los payloads solo llevan IDs y valores sanitizados.
