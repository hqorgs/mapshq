// Writes the dashboard's themes (#234) from the shared desktop catalogue:
//   bun scripts/build-dashboard-themes.ts
// Run it after an stx upgrade changes the catalogue; tests/unit/dashboard-themes.test.ts
// fails until the committed file matches.
import { themesCss } from '../app/Support/dashboard-themes'

const file = new URL('../resources/assets/styles/dashboard-themes.css', import.meta.url).pathname
await Bun.write(file, themesCss())
console.log(`Wrote ${file}`)
