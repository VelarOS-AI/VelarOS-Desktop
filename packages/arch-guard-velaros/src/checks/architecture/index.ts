import type { Check } from '@velaros-ai/arch-guard'

import { mainBundlePlatformPackages } from './mainBundlePlatformPackages'
import { modelRuntimeComposition } from './modelRuntimeComposition'
import { noEnumDispatchRegression } from './noEnumDispatchRegression'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'

const architectureChecks: readonly Check[] = [
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  noEnumDispatchRegression,
  rendererStyles,
  sharedCoreSingleSource,
]

export {
  architectureChecks,
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  noEnumDispatchRegression,
  rendererStyles,
  sharedCoreSingleSource,
}
