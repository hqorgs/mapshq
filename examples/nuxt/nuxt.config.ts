export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  telemetry: false,
  // NUXT_PUBLIC_MAPSHQ_KEY sets it.
  runtimeConfig: { public: { mapshqKey: '' } },
})
