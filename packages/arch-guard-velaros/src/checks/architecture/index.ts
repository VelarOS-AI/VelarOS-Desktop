import type { Check } from '@velaros/arch-guard'

import { browserCompositionBoundary } from './browserCompositionBoundary'
import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { kernelClusterBoundary } from './kernelClusterBoundary'
import { modelProviderBindings } from './modelProviderBindings'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'
import { toolFileBoundaries } from './toolFileBoundaries'
import { workbenchProductBoundary } from './workbenchProductBoundary'
import { workstreamOwnership } from './workstreamOwnership'

const architectureChecks: readonly Check[] = [
  browserCompositionBoundary,
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
]

export {
  architectureChecks,
  browserCompositionBoundary,
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
}
