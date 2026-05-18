import type { Check } from '@velaros/arch-guard'

import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { modelProviderBindings } from './modelProviderBindings'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'

const architectureChecks: readonly Check[] = [
  centralizedRuntimeConfig,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
]

export {
  architectureChecks,
  centralizedRuntimeConfig,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
}
