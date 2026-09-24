import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isSiteBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'

/**
 * 浏览器运行时是否已接回当前 Platform。接回之前浏览器舞台、预览窗口、截图分组与浏览器设置一律
 * 不出现，对话里的链接改用系统浏览器打开；已有的浏览器会话照旧可见可读。
 */
export const BrowserWorkspaceConnected = getSpaceDescriptor(WorkspaceSpaceKind.Browser).connected

/**
 * 浏览器舞台由当前成员的 space 决定，而不是由仅存在于当前 renderer 生命周期里的
 * browser context / 起始页开关决定。这样冷启动恢复到无 URL 的浏览器成员时，舞台仍会
 * 挂载并自然显示起始页；切到 system/project 成员时也会立即卸载。
 * 空间可组装（宪章 §2）：站点绑定语义查 descriptor（binding=site），不再按枚举硬分派。
 */
export function shouldPresentBrowserWorkspaceStage(space: WorkspaceSpaceKind): boolean {
  return isSiteBoundSpace(space)
}
