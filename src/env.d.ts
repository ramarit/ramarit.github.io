interface ImportMetaEnv {
  readonly PUBLIC_POSTHOG_KEY?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** Unique per build (see astro.config.mjs). */
declare const __BUILD_ID__: string
