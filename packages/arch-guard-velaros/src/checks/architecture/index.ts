import type { Check } from '@velaros/arch-guard'

import { browserCompositionBoundary } from './browserCompositionBoundary'
import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { kernelClusterBoundary } from './kernelClusterBoundary'
import { memoryProductBoundary } from './memoryProductBoundary'
import { modelProviderBindings } from './modelProviderBindings'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'
import { toolFileBoundaries } from './toolFileBoundaries'
import { uiColorLiteralClosure } from './uiColorLiteralClosure'
import { uiComponentFormClosure } from './uiComponentFormClosure'
import { workbenchProductBoundary } from './workbenchProductBoundary'
import { workstreamOwnership } from './workstreamOwnership'

const architectureChecks: readonly Check[] = [
  browserCompositionBoundary,
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  memoryProductBoundary,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  uiColorLiteralClosure,
  uiComponentFormClosure,
  workbenchProductBoundary,
  workstreamOwnership,
]

export {
  architectureChecks,
  browserCompositionBoundary,
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  memoryProductBoundary,
  modelProviderBindings,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  uiColorLiteralClosure,
  uiComponentFormClosure,
  workbenchProductBoundary,
  workstreamOwnership,
}
