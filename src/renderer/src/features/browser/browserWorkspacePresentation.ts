import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isSiteBoundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'

/**
 * 浏览器舞台由当前成员的 space 决定，而不是由仅存在于当前 renderer 生命周期里的
 * browser context / 起始页开关决定。这样冷启动恢复到无 URL 的浏览器成员时，舞台仍会
 * 挂载并自然显示起始页；切到 system/project 成员时也会立即卸载。
 * 空间可组装（宪章 §2）：站点绑定语义查 descriptor（binding=site），不再按枚举硬分派。
 */
export function shouldPresentBrowserWorkspaceStage(space: WorkspaceSpaceKind): boolean {
  return isSiteBoundSpace(space)
}
