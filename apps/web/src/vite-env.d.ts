/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_GOOGLE_MAPS_EMBED_KEY?: string;
  readonly VITE_FREE_MODE?: string;
  readonly VITE_AUXILIARES_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
