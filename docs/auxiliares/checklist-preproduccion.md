# Lista de verificación antes de encender `AUXILIARES_ENABLED` en producción

- [ ] Las claves de cifrado de campos y del índice ciego están generadas y cargadas como variables de entorno, con su respaldo fuera del servidor.
- [ ] Las migraciones de B1 a B6 están aplicadas. Los `down.sql` están probados en staging.
- [ ] Se definió `AUX_RETENTION_MONTHS` (o se acepta el valor por defecto, 12).
- [ ] El correo saliente está configurado (`MAIL_FROM` y el remitente de auxiliares) y se probó con una invitación real.
- [ ] Los textos legales (términos y confidencialidad) son los aprobados por el área legal, con su versión cargada. No se usan textos inventados.
- [ ] `/admin/auxiliares/*` funciona con un administrador real: verificar un firmante, ejecutar el barrido en modo `dryRun` y una recuperación de prueba en staging.
- [ ] `audit:verify` da `ok` en staging después de una prueba completa.
- [ ] Se hizo una prueba completa por rol (médico, farmacia, laboratorio y auxiliar) y de aislamiento entre entidades.
- [ ] El equipo de soporte conoce el procedimiento de recuperación manual (guía técnica).
- [ ] Hay un plan de reversión: apagar la bandera (las rutas desaparecen y los datos se conservan).
