/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BACKEND_MODE?: string;
  readonly VITE_DAILY_FEED_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
