import { defineDesktopModMainContribution } from '../../mainRegistry'
import { OfficeModId } from '../manifest'

/** OfficeHostApi 由主执行上下文提供；工具实现和 renderer 预览均由本 Mod 注册。 */
export const OfficeModMainContribution = defineDesktopModMainContribution({
  modId: OfficeModId,
  trust: 'bundled-official',
  services: [],
  ipc: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
