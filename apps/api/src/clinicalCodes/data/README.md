# Bundled code lists (no AI, no network)

- `cie10.ts`: CIE-10 (Spanish) diagnosis codes of 3–5 characters, from the Spanish-language CIE-10-ES Diagnósticos list
  (Ministerio de Sanidad de España). Official titles only. 6/7-character extensions were dropped.
  NOTE: this is the Spanish *clinical modification* (ICD-10-CM based), NOT the WHO/OPS CIE-10 that the Dominican MSP / SNS
  use (3–4 characters). Licensing: Ministerio de Sanidad open-data reuse conditions allow commercial reuse with attribution
  ("Origen de los datos: Ministerio de Sanidad"; see sede.mscbs.gob.es/datosabiertos/condiciones.htm). The OPS Spanish CIE-10
  publication (pre-2019) is "all rights reserved" and the WHO ICD-10 is only licensed on request (pubrights@paho.org), so it
  is NOT bundled. 5-character codes and some 4-character codes can differ from the OPS edition: the UI says so and the doctor
  confirms every code.
- `loinc.ts`: curated subset of ~90 common lab observations, Spanish names. Contains content from LOINC® (http://loinc.org),
  © Regenstrief Institute, Inc., used under the LOINC license (attribution shown in the UI). The full table needs a LOINC account.
- DSM-5: no separate list. Only the CIE-10 F-chapter codes (shared by both systems), with the CIE-10 title. No DSM-5 manual text.
