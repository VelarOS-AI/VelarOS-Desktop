import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@velaros/core/constants/workspaceSpaces'

/**
 * 浏览器舞台由当前成员的 space 决定，而不是由仅存在于当前 renderer 生命周期里的
 * browser context / 起始页开关决定。这样冷启动恢复到无 URL 的浏览器成员时，舞台仍会
 * 挂载并自然显示起始页；切到 system/project 成员时也会立即卸载。
 */
export function shouldPresentBrowserWorkspaceStage(space: WorkspaceSpaceKindValue): boolean {
  return space === WorkspaceSpaceKind.Browser
}
