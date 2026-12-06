import { Action } from '@stacksjs/actions/runtime'
import { cachedJson } from '../../Coverage/http'
import schema from '../../../docs/api/coverage.schema.json'

/** `GET /api/coverage.schema.json` (#128): the JSON Schema the coverage report validates against. */
export default new Action({
  name: 'CoverageSchemaAction',
  description: 'The JSON Schema of the coverage report',
  method: 'GET',

  responses: {
    200: { description: 'JSON Schema (draft 2020-12)' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
  },

  async handle(request) {
    return cachedJson(request as unknown as Request, schema, { maxAge: 3600 })
  },
})
