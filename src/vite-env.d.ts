/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "auto" (default): try the PHP API, fall back to bundled mock data. "mock": never call the API. "api": API only. */
  readonly VITE_DATA_SOURCE?: 'auto' | 'mock' | 'api';
  /** Base URL of the PHP API, relative to index.html. Default "./api". */
  readonly VITE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
