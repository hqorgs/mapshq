import { defineValidator } from '@stacksjs/validation'
import { validRelease } from '../Data/releaseControl'

/** An index release a remote box may name, trimmed, as a release directory accepts it. */
export default defineValidator<string | null>({
  name: 'ReleaseId',
  message: 'release is a release id',
  runWhenEmpty: true,
  transform: value => validRelease(value),
  validate: release => release !== null || 'release is a release id',
})
