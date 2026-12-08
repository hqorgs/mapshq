/**
 * Test Setup
 *
 * Runs before every test file. Sets environment variables that must
 * be present before any @stacksjs/* packages are evaluated, then
 * initialises the test environment.
 */

// Env vars that config reads at module-evaluation time.
if (!Bun.env.STRIPE_SECRET_KEY)
  Bun.env.STRIPE_SECRET_KEY = 'sk_test_fake_key_for_testing'

// The release pointer and the Tier 2 store default to `storage/maps/`, where a
// developer's own `maps:load` leaves an active release. The API follows that
// pointer (#41), so a suite that installed its own release would be switched
// to whatever the checkout last loaded. Each run gets an empty directory of
// its own instead, unless the variables are set on purpose.
{
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  if (!Bun.env.MAPS_RELEASE_POINTER || !Bun.env.MAPS_STORE_PATH) {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-test-release-'))
    Bun.env.MAPS_RELEASE_POINTER ??= join(dir, 'current.json')
    Bun.env.MAPS_STORE_PATH ??= join(dir, 'current')
  }
}

// Loaded with import(), not `import` statements: those are hoisted above the
// assignment, so @stacksjs/config (which @stacksjs/testing pulls in) was
// evaluated with the key still empty. Whether that mattered depended on load
// timing: a lone file saw the key, but under `bun test --isolate` (how
// `buddy test` runs) every file after the first read an empty one.
const { applyRuntimeDirectoryEnv } = await import('@stacksjs/path')
const { bootTestEnvironment } = await import('@stacksjs/testing')

// The suite does not go through the preloader, so point stx and ts-cloud at
// `storage/` here too. Without it a test that renders a template or touches a
// cloud helper would write to `.stx` / `.ts-cloud` in the project root.
applyRuntimeDirectoryEnv()

// Test env plus the server's auto-imports, so app code written without
// imports (`new Action(...)`, `route.get(...)`, `User.find(...)`) loads here
// exactly as it does in the running app.
await bootTestEnvironment()

// `@stacksjs/stx`'s reactivity flushes effects through requestAnimationFrame,
// which Bun's non-DOM test runtime does not provide. It schedules through a
// NESTED rAF, so the inner callback lands well after the test that triggered
// it — any suite that installed the shim itself and tore it down afterwards
// left that callback calling a function that no longer existed, surfacing as
// "TypeError: requestAnimationFrame is not a function" between tests. That
// failed the run through bun's exit code while the summary still read 0 fail.
//
// Installed here instead: rAF never exists in this runtime, so there is
// nothing to restore and no window in which it can go missing. Guarded so a
// real DOM environment keeps its own implementation.
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number) as typeof requestAnimationFrame

  globalThis.cancelAnimationFrame = ((handle: number) =>
    clearTimeout(handle as unknown as ReturnType<typeof setTimeout>)) as typeof cancelAnimationFrame
}
