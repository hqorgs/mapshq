/** Prints production's Typesense flags, one a line, for scripts/index-build.sh. */

import { productionTypesenseFlags } from '../app/Support/typesenseFlags'

process.stdout.write(`${productionTypesenseFlags().join('\n')}\n`)
