import type { Check } from '../../engine/index'

import { mainBundlePlatformPackages } from './mainBundlePlatformPackages'
import { modelRuntimeComposition } from './modelRuntimeComposition'
import { rendererStyles } from './rendererStyles'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'

const architectureChecks: readonly Check[] = [
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  rendererStyles,
  sharedCoreSingleSource,
]

export {
  architectureChecks,
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  rendererStyles,
  sharedCoreSingleSource,
}
