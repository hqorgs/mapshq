export {}

declare global {
  /**
   * The request bun-plugin-stx's serve path is rendering, request included.
   *
   * `requestContext` answers with what a page reads (cookies, path, query);
   * this carries the `Request` itself, for a page that has to make a call as
   * that request (app/Billing/page-gate.ts). Undefined in a standalone render.
   */
  const __stxServeContext: import('bun-plugin-stx/serve').ServeRequestContext | undefined
}
