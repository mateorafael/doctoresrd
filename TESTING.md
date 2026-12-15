# Pruebas de DoctoresRD

Este documento explica, en palabras simples, qué pruebas corren solas, cómo leer un resultado en rojo y cómo correr todo en tu computadora.

La idea es sencilla: **si todo está en verde, el cambio no rompió nada de lo importante.** Si algo sale en rojo, no se hace merge hasta entender por qué.

---

## 1. Qué corre y cuándo

La web y la API corren en Cloudflare Workers y **no se despliegan desde GitHub** (ver [docs/ci.md](docs/ci.md) y [docs/hosting-region.md](docs/hosting-region.md)). GitHub Actions solo prueba el código.

| Qué | Cuándo corre | Dónde lo ves | Cuánto tarda |
| --- | --- | --- | --- |
| **CI** (`.github/workflows/ci.yml`) | En cada Pull Request y en cada push a `main` (se omite si el cambio es solo de `*.md` o `docs/`) y a mano | Pestaña **Checks** del PR / pestaña **Actions** | ~10 min |
| **Smoke en producción** (`.github/workflows/smoke.yml`) | Dos veces al día y cuando lo lances a mano | Pestaña **Actions** → "Smoke (producción)" | ~2 min |
| **Pre-push** (`.githooks/pre-push`) | En tu computadora, en cada `git push` | La terminal | ~2 min |

### CI tiene tres partes (corren al mismo tiempo)

1. **Build, typecheck, unit tests y Prisma**
   - ESLint y Prettier (`npm run lint`, `npm run format:check`).
   - `npm run build` (shared, cliente Prisma, API y web) y typecheck de TypeScript en todos los paquetes.
   - Pruebas de la API y de la web, incluyendo las pruebas de hora que corren como si la computadora estuviera en **Tokio** y en **Los Ángeles** (para que la hora de RD nunca se corra).
   - Prisma: valida el `schema.prisma`, aplica **todas las migraciones desde cero** en un Postgres 16 vacío, verifica que migraciones y schema coincidan (sin "drift") y corre el seed.
2. **E2E (Playwright) + móvil**
   - Levanta la API local con datos falsos (`USE_FAKE_DATA=true`, `BILLING_MODE=fake`, sin llaves reales) y la web compilada.
   - Un Chrome real hace los recorridos como lo haría una persona. El navegador **bloquea todo lo externo** (mapas, geocodificación, fuentes).
   - Al final corre el chequeo de pantallas móviles (`check:mobile`): ninguna página puede moverse de lado en 360, 375, 390, 414, 768 ni 1280 px.
3. **E2E en modo base de datos (Postgres 16)**
   - La API corre con `USE_FAKE_DATA=false` sobre un Postgres 16 con todas las migraciones y con el rol de mínimo privilegio `drd_app` (`deploy/db-roles.sql`), igual que en producción.
   - Corre las pruebas de integración `*Db` (`npm run test:db`, incluida la de reinicio: todo sigue ahí después de matar y volver a levantar la API) y los mismos recorridos de Playwright con los datos de demostración sembrados en Postgres.

### Smoke en producción (solo lectura)

Revisa el sitio real (https://www.doctoresrd.com y https://api.doctoresrd.com) **sin crear nada**: no inicia sesión, no reserva, no paga.

- `/health` responde `ok`.
- Los errores de la API traen `requestId` (para buscarlos en los logs y en Admin → Registro).
- La API lista médicos públicos (puede estar vacía; con `SMOKE_REQUIRE_DOCTORS=1` una lista vacía falla).
- El inicio carga y la búsqueda responde, **sin errores de JavaScript**.
- Las páginas públicas (`/login`, `/privacidad`, `/doctor`) cargan y un perfil público carga, sin errores de JavaScript.

Si el smoke falla, el run queda en rojo y **GitHub te manda un email** (a la cuenta dueña del repo).

---

## 2. Cómo leer un check en rojo en un PR

1. Abre el PR y baja hasta la caja de checks. Haz clic en **Details** del check en rojo.
2. A la izquierda verás los pasos. El que tiene ❌ es el que falló. Ábrelo.
3. Según el paso:
   - **Typecheck**: el mensaje dice el archivo y la línea con el error de TypeScript.
   - **API tests / Web tests**: busca `not ok` o `✖`; debajo sale el nombre de la prueba y qué se esperaba vs. qué salió.
   - **Prisma — migrations match schema**: cambiaste `schema.prisma` sin crear la migración (o al revés). Corre `npx prisma migrate dev` en `apps/api` para generarla.
   - **E2E**: cada escenario sale con ✓ o ✘ y su nombre en español (el mismo de la lista de abajo). En la parte de arriba del run también aparecen anotaciones con el error.
4. Para E2E hay más detalles: en la página del run, abajo, en **Artifacts**, descarga `playwright-report-…`. Descomprime y corre:
   ```bash
   npx playwright show-report ruta/a/playwright-report
   ```
   Ahí ves cada paso, capturas de pantalla y un **trace** (una grabación paso a paso) del escenario que falló.
5. En CI cada escenario E2E se reintenta **1 vez**. Si pasa en el segundo intento sale como "flaky": no bloquea, pero vale la pena revisarlo.


---

## 3. Cómo correr todo en tu computadora

Requisitos: Node 22 (`nvm use` lee `.nvmrc`), `npm ci` en la raíz y Google Chrome instalado.

```bash
npm ci                   # instalar dependencias (también instala el hook pre-push)
npm run check            # lo mismo que corre el hook: lint + formato + typecheck + pruebas de API y web (~2 min)
npm run build            # compilar todo
npm test                 # pruebas de API + web (incluye Tokio y Los Ángeles)
npm run typecheck        # TypeScript en todos los paquetes
npm run test:e2e         # compila y corre todos los escenarios E2E + chequeo móvil
npm run test:e2e:smoke   # smoke de SOLO LECTURA contra producción
```

El hook pre-push corre `npm run check` antes de cada `git push`. Usa `git push --no-verify` solo en cambios de documentación.

Las pruebas `*Db` necesitan un Postgres 16 propio y la configuración de roles; los pasos están en [docs/ci.md](docs/ci.md).

Chequeo móvil suelto (necesita la API y la web corriendo, por ejemplo con `npm run dev:api` y `npm run dev:web`):

```bash
npm run check:mobile
# o contra otra URL:
BASE_URL=https://www.doctoresrd.com API_URL=https://api.doctoresrd.com npm run check:mobile
```

Trucos útiles para E2E (dentro de `apps/e2e`):

```bash
npx playwright test --project=flows              # solo los recorridos, sin el chequeo móvil
npx playwright test tests/billing.spec.ts        # un solo archivo
npx playwright test --headed                     # ver el navegador mientras corre
npx playwright show-report                       # abrir el último reporte
E2E_API_PORT=5311 E2E_WEB_PORT=5312 npx playwright test   # otros puertos si 4311/4312 están ocupados
```

Las pruebas E2E usan sus propios puertos (4311 API, 4312 web) y su propia carpeta de build (`apps/web/dist-e2e`), así que no chocan con tu `npm run dev`. Si no tienes Google Chrome, instala Chromium con `npx playwright install chromium` y corre las pruebas con `E2E_CHROME_CHANNEL=` (vacío).

---

## 4. Lista de escenarios (E2E)

Todos usan los datos falsos fijos de la API (María, Luis, Ana, Elena activos; Andrés Batista, Sofía y Carlos ocultos). Cada uno falla también si aparece un error de JavaScript no controlado en la página.

### Búsqueda (`tests/search.spec.ts`)
- [x] El inicio muestra solo la tarjeta de búsqueda (sin resultados).
- [x] Búsqueda en todo el país sin ubicación: salen los médicos activos y nunca el inactivo (Dr. Andrés Batista).
- [x] Filtros: especialidad (Pediatría), idioma (Portugués), género (masculino) y nombre (Elena).
- [x] Búsqueda por radio con ubicación simulada (Santiago, 5 km → solo Luis; sin límite → todos).

### Perfil público (`tests/profile.spec.ts`)
- [x] El perfil muestra formación, idiomas, los dos consultorios, etiquetas con sus colores y el sello de verificado con su explicación al pasar el mouse.
- [x] Un médico sin plan activo muestra «Perfil no disponible» (perfil y página de reserva).

### Reserva y zona horaria (`tests/booking-timezone.spec.ts`)
- [x] Un paciente con el navegador en **Tokio** reserva las **2:30 p. m.**: la cuadrícula, el formulario, la confirmación, "Mis reservas" del médico y su cuadrícula muestran 2:30 p. m. (la cita se guarda como 18:30 UTC). Prueba contra el error de la hora corrida.

### Área del médico: horario (`tests/doctor-schedule.spec.ts`)
- [x] Marca un horario nuevo en la cuadrícula semanal, guarda («Horario guardado: +1 / −0») y queda reservable.
- [x] Bloquea horario con citas en conflicto: cancela una, conserva otra, y la cuadrícula lo refleja.
- [x] Cancela una cita y la cuadrícula libera el horario **sin recargar**.
- [x] "Mis reservas" muestra «Próximas» primero y luego «Pasadas».

### Área del médico: perfil (`tests/doctor-profile-edit.spec.ts`)
- [x] Formación: agregar, mover arriba y quitar.
- [x] Sitio web: se agrega `https://` solo.
- [x] Idiomas: quitar y agregar.
- [x] Consultorio nuevo por nombre + dirección con geocodificación **simulada** (sin llamar a Nominatim) y pin ubicado con un clic en el mapa; se guarda y se ve en el perfil público.

### Pagos en modo fake (`tests/billing.spec.ts`)
- [x] Un médico nuevo queda inactivo (no sale en búsqueda).
- [x] Paga el plan anual RD$5,400 → queda visible.
- [x] No puede comprar el plan dos veces.
- [x] Impulso RD$500 / 3 días, y no puede comprarlo dos veces.
- [x] Cancela el plan y lo reactiva con «Reactivar».

### Reseñas (`tests/reviews.spec.ts`)
- [x] Un paciente deja reseña con etiquetas; queda pendiente (no pública) hasta que el médico la acepta.
- [x] Un médico con sesión iniciada no puede dejar reseñas.

### Reportes y Admin (`tests/report-admin.spec.ts`)
- [x] «Reportar problema» se envía y aparece en Admin → Reportes.
- [x] El login de admin lleva a `/admin`.
- [x] Admin → Registro muestra los eventos de las citas (y se pueden buscar por id).

### Móvil (`tests/mobile-layout.spec.ts`)
- [x] Ninguna página se mueve de lado en 360, 375, 390, 414, 768 y 1280 px (inicio, resultados, perfil, reserva, login, registro, área del médico, diálogos, admin).

### Smoke en producción (`smoke/production.spec.ts`, solo lectura)
- [x] `/health` ok.
- [x] Errores de la API con `requestId`.
- [x] La API lista médicos públicos (puede estar vacía).
- [x] Inicio + búsqueda responde, sin errores JS.
- [x] Las páginas públicas (login, privacidad, área del médico) cargan, sin errores JS.
- [x] Un perfil público carga, sin errores JS.

### Otros archivos de `apps/e2e/tests`

Además de los anteriores hay escenarios para el expediente médico (`emr-*.spec.ts`: cuentas, registros, dental, seguro, pacientes sin reclamar, verificación), dependientes y borrado de usuarios por el administrador (`admin-*.spec.ts`), recuperación de contraseña, privacidad, términos, SEO (`seo.spec.ts`), diálogos con teclado, centrado del login y botón de volver por rol. Cada archivo describe sus casos con `test(...)`.

---

## 5. Minutos de GitHub Actions

Mantén Actions dentro del plan gratis y **nunca subas un límite de gasto** (ver [docs/ci.md](docs/ci.md)). Los cambios solo de documentación no disparan CI. CI corre 3 trabajos en paralelo (~10 minutos en total por run) y la concurrencia cancela los runs reemplazados; el smoke corre dos veces al día (~2 minutos). Puedes ver el uso en GitHub → Settings → Billing → Usage.
