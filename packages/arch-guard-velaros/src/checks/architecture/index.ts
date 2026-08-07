import type { Check } from '@velaros-ai/arch-guard'

import { browserCompositionBoundary } from './browserCompositionBoundary'
import { capabilityOwnershipBoundary } from './capabilityOwnershipBoundary'
import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { mainBundlePlatformPackages } from './mainBundlePlatformPackages'
import { memoryProductBoundary } from './memoryProductBoundary'
import { modelProviderBindings } from './modelProviderBindings'
import { modelRuntimeComposition } from './modelRuntimeComposition'
import { noEnumDispatchRegression } from './noEnumDispatchRegression'
import { rendererPortablePackageBoundary } from './rendererPortablePackageBoundary'
import { rendererStyles } from './rendererStyles'
import { requireApprovalPortForConfirmation } from './requireApprovalPortForConfirmation'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'
import { toolFileBoundaries } from './toolFileBoundaries'
// uiColorLiteralClosure / uiComponentFormClosure 已随 ui 簇退役(2026-07-24 U2 拆仓):
// 指纹基线型棘轮门无法改读 sibling(全量指纹重算=禁令的基线重生),§12.9 监督权随
// arch-guard 分发批收编进 ui 包自持(当时的 VelarOS-UI 仓已于 2026-07-29 并入
// VelarOS-Platform,现为 `@velaros-ai/ui` 包内的 check:ui-* 门)。
import { workbenchProductBoundary } from './workbenchProductBoundary'
import { workstreamOwnership } from './workstreamOwnership'

const architectureChecks: readonly Check[] = [
  browserCompositionBoundary,
  capabilityOwnershipBoundary,
  centralizedRuntimeConfig,
  mainBundlePlatformPackages,
  memoryProductBoundary,
  modelProviderBindings,
  modelRuntimeComposition,
  noEnumDispatchRegression,
  rendererPortablePackageBoundary,
  rendererStyles,
  requireApprovalPortForConfirmation,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
]

export {
  architectureChecks,
  browserCompositionBoundary,
  capabilityOwnershipBoundary,
  centralizedRuntimeConfig,
  mainBundlePlatformPackages,
  memoryProductBoundary,
  modelProviderBindings,
  modelRuntimeComposition,
  noEnumDispatchRegression,
  rendererPortablePackageBoundary,
  rendererStyles,
  requireApprovalPortForConfirmation,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
}
