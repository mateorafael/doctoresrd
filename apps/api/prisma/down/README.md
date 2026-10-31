# Reversos (down) de migraciones de Facturación

Prisma no ejecuta "down". Cada migración `fact_*` tiene aquí su reverso:

```sh
psql "$DATABASE_URL" -f prisma/down/<migración>.down.sql   # en orden inverso
```

Cada script borra también su fila de `_prisma_migrations`, así que `prisma migrate deploy` la vuelve a aplicar.
Las tablas de facturación no tienen FK desde tablas clínicas: revertir no afecta récords.
