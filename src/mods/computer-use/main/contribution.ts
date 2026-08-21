import { defineDesktopModMainContribution } from '../../mainRegistry'
import { ComputerUseModId } from '../manifest'

/** Sidecar 与工具上下文仍复用 Host 端口；能力实现和注册面由本 Mod 拥有。 */
export const ComputerUseModMainContribution = defineDesktopModMainContribution({
  modId: ComputerUseModId,
  trust: 'bundled-official',
  services: [],
  ipc: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
