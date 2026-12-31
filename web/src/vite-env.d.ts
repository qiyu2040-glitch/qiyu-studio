/// <reference types="vite/client" />

declare const __QIYU_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_QIYU_UPDATE_MANIFEST_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
