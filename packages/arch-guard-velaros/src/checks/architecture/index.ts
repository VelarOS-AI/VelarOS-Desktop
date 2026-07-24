import type { Check } from '@velaros/arch-guard'

import { browserCompositionBoundary } from './browserCompositionBoundary'
import { centralizedRuntimeConfig } from './centralizedRuntimeConfig'
import { kernelClusterBoundary } from './kernelClusterBoundary'
import { memoryProductBoundary } from './memoryProductBoundary'
import { modelProviderBindings } from './modelProviderBindings'
import { noEnumDispatchRegression } from './noEnumDispatchRegression'
import { rendererStyles } from './rendererStyles'
import { requireApprovalPortForConfirmation } from './requireApprovalPortForConfirmation'
import { sharedCoreSingleSource } from './sharedCoreSingleSource'
import { toolFileBoundaries } from './toolFileBoundaries'
// uiColorLiteralClosure / uiComponentFormClosure 已随 ui 簇退役(2026-07-24 U2 拆仓):
// 指纹基线型棘轮门无法改读 sibling(全量指纹重算=禁令的基线重生),§12.9 监督权随
// arch-guard 分发批收编进 velaros-ui 仓(该仓 README 已挂账)。
import { workbenchProductBoundary } from './workbenchProductBoundary'
import { workstreamOwnership } from './workstreamOwnership'

const architectureChecks: readonly Check[] = [
  browserCompositionBoundary,
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  memoryProductBoundary,
  modelProviderBindings,
  noEnumDispatchRegression,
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
  centralizedRuntimeConfig,
  kernelClusterBoundary,
  memoryProductBoundary,
  modelProviderBindings,
  noEnumDispatchRegression,
  rendererStyles,
  requireApprovalPortForConfirmation,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
}
