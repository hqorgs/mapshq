import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { parseLanguage } from '../../Search/params'
import { listCategories } from '../../Search/Query/CategoryDetector'
import { problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'
import { documentedParams } from '../../Search/paramDocs'

/**
 * `GET /v1/categories` (#151): lists the public POI category taxonomy and
 * localized labels for clients rendering search-box category chips.
 */
export default new Action({
  name: 'CategoriesAction',
  description: 'List public POI categories and localized labels',
  method: 'GET',

  validations: documentedParams('language'),
  validationResponse: errors => validationProblem(errors, getTraceId()),

  responses: {
    200: { description: '`{ categories: [{ id, label, labels }] }`' },
    ...problemResponses('invalid_parameter', 'internal_error'),
  },

  async handle(request) {
    try {
      const language = parseLanguage(name => request.get(name) as string | null | undefined)
      const categories = listCategories(language)
      return new Response(JSON.stringify({ categories }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=86400',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
