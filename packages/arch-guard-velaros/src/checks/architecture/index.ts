import type { Check } from '@velaros/arch-guard'

import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { modelProviderBindings } from './modelProviderBindings'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'
import { toolFileBoundaries } from './toolFileBoundaries'
import { workbenchProductBoundary } from './workbenchProductBoundary'

const architectureChecks: readonly Check[] = [
  centralizedRuntimeConfig,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
]

export {
  architectureChecks,
  centralizedRuntimeConfig,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
}
