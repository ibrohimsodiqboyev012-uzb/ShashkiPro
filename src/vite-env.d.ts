/// <reference types="vite/client" />

/**
 * Set by the build from `COACH_API` (see .env.example). When present, the app
 * calls that hosted `/api/coach` endpoint instead of its own origin — this is
 * how the packaged .exe/.apk reach the owner's server without a local key.
 *
 * There is no build-injected key: the model credentials live only in the
 * server environment (`GEMINI_API_KEY`).
 */
declare const __COACH_API__: string | null;

interface ImportMetaEnv {
  /** Adsgram.ai reward video blok ID (ochiq qiymat). */
  readonly VITE_ADSGRAM_BLOCK_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
