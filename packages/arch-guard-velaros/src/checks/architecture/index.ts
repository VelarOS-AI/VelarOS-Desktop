import type { Check } from '@velaros-ai/engineering/guard'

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
