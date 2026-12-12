/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Replaced with a boolean literal in vite.config.ts at build time. */
  readonly VITE_IS_NATIVE_ANDROID?: boolean;
  readonly VITE_DELETE_ACCOUNT_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
