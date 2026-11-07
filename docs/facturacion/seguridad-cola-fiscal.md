# Reintentos y exclusión de la cola fiscal

El billing web de AZUL solo genera recibos internos no fiscales. No crea e-CF ni envía PDF/QR fiscales.

El adaptador DGII legado no permite emisiones desde la fábrica web: su origen es web, no escritorio. Ni `FISCAL_PROVIDER=dgii` ni las variables de producción levantan esa prohibición. Un runtime de escritorio debe identificarse explícitamente en el constructor. Además, el ambiente de producción exige `DGII_AMBIENTE=prod`, `DGII_PRODUCTION_ENABLED=1` y modo gratis desactivado. **Esta corrección no activa ni cambia ninguna variable de despliegue.** El proveedor por defecto continúa siendo mock y el ambiente DGII por defecto, pruebas.

## Invariantes

- Se persisten el XML e-CF y, cuando corresponde, el RFCE firmado antes de cualquier operación de red. El reintento utiliza exactamente esos bytes y no vuelve a firmar el documento.
- Un RFCE cuyo envío comenzó pero no tiene resultado final/track requiere conciliación. No se transmite automáticamente otra vez. Filas históricas sin el RFCE firmado tampoco se reconstruyen silenciosamente.
- Cada arriendo recibe un token nuevo. Toda escritura del worker verifica token y vencimiento; un worker viejo no puede modificar resultados ni insertar eventos de otro arriendo.
- La asignación del e-NCF y el incremento de la secuencia se confirman o revierten en la misma transacción.

Aplicar la migración `20261119010000_fiscal_retry_fencing` antes del código. No se hicieron llamadas reales a DGII o AZUL en las pruebas.
