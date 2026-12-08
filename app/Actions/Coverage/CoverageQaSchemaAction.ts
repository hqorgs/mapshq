import { Action } from '@stacksjs/actions/runtime'
import { cachedJson } from '../../Coverage/http'
import schema from '../../../docs/api/coverage-qa.schema.json'

/** `GET /api/coverage-qa.schema.json` (#43): the JSON Schema a release's `coverage.json` validates against. */
export default new Action({
  name: 'CoverageQaSchemaAction',
  description: 'The JSON Schema of a release\'s coverage round trip (coverage.json)',
  method: 'GET',

  responses: {
    200: { description: 'JSON Schema (draft 2020-12)' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
  },

  async handle(request) {
    return cachedJson(request as unknown as Request, schema, { maxAge: 3600 })
  },
})
