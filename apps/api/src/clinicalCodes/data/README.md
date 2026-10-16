# Code lists (no AI)

- **CIE-10 (OMS/OPS, Spanish, 3–4 characters)**: NOT stored in this repository. `../paho.ts` reads the OPS public online tool
  "CIE-10 en línea, Volumen 1" (https://ais.paho.org/classifications/chapters/, 22 chapter pages) at runtime, keeps the leaf codes
  (3-character categories without subdivisions + 4-character subcategories, ~9,600 codes) in memory and in a cache file
  (`CIE10_CACHE_DIR`, default the OS temp dir; refreshed after 30 days) and never republishes the pages. Codes: no dot inside the
  list (E119), shown as E11.9. Shared 4th-character subdivisions (E10–E14, K25–K28, O03–O06…) are applied to their categories
  (title = category title + ", " + subdivision). Asterisk (manifestation) codes are not offered on their own.
  If the OPS site cannot be reached, a short built-in list (~20 common diagnoses, names written for DoctoresRD) is used until the
  next successful load (retry every 5 minutes). `CIE10_REMOTE=0` disables the network read (tests).
  **Why runtime and not bundled:** the Spanish CIE-10 (OPS Publicación Científica 544, 2003 edition, also the online tool) is
  © OMS/OPS with no open licence; WHO states that the Spanish version is not available in database form and that its use is
  licensed by OPS (pubrights@paho.org). The WHO ICD-10 2019 (English/French) is CC BY-ND 3.0 IGO: it may be copied verbatim with
  attribution, but translations/adaptations (a Spanish list built from it) need WHO permission. So the data is not copied into this
  repo; DoctoresRD reads the OPS public tool the way a browser does. To bundle the list, ask OPS for permission (pubrights@paho.org).
  Attribution shown in the UI, Privacidad and Términos: "CIE-10, OMS/OPS (Organización Panamericana de la Salud)".
- `loinc.ts`: curated subset of ~90 common lab observations, Spanish names. Contains content from LOINC® (http://loinc.org),
  © Regenstrief Institute, Inc., used under the LOINC license (attribution shown in the UI). The full table needs a LOINC account.
- DSM-5: no separate list. Only the CIE-10 F-chapter codes (shared by both systems), with the CIE-10 title. No DSM-5 manual text.
