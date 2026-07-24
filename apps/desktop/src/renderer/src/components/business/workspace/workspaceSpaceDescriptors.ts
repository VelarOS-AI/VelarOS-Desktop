import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { MessageKey } from '@/i18n'

/**
 * 工作区分类的前端描述符——label/hint 文案 key 与展示顺序的单一来源。
 * 后端语意（WorkspaceSpaceKind）不动；接入新工作区时在这里加一条描述符
 * （图标在 WorkspaceSpaceIcon 里对应加一项），切换器/侧边栏即可自动带出。
 */
export interface WorkspaceSpaceDescriptor {
  kind: WorkspaceSpaceKind
  /** 分类名（如「日常任务」）——切换器分段、下拉条目、会话来源标签共用。 */
  labelKey: MessageKey
  /** 定位说明（如「处理日常事务与轻量编码」）——悬浮提示等场景使用。 */
  hintKey: MessageKey
  /** 空会话落地页标题——明确当前工作区的任务边界。 */
  startTitleKey: MessageKey
  /**
   * 是否具备工作区文件级能力（文件变更汇总 / 回退选文件）——仅 project 空间为真。
   * host 无关的会话壳按此能力位分派，不再散写 `space === WorkspaceSpaceKind.Project`。
   */
  supportsWorkspaceFiles: boolean
}

export const WORKSPACE_SPACE_DESCRIPTORS: Readonly<
  Record<WorkspaceSpaceKind, WorkspaceSpaceDescriptor>
> = {
  [WorkspaceSpaceKind.System]: {
    kind: WorkspaceSpaceKind.System,
    labelKey: 'workspace.systemRoot',
    hintKey: 'workspace.systemRootHint',
    startTitleKey: 'workspace.systemStartTitle',
    supportsWorkspaceFiles: false,
  },
  [WorkspaceSpaceKind.Project]: {
    kind: WorkspaceSpaceKind.Project,
    labelKey: 'workspace.projectRoot',
    hintKey: 'workspace.projectRootHint',
    startTitleKey: 'workspace.projectStartTitle',
    supportsWorkspaceFiles: true,
  },
  [WorkspaceSpaceKind.Browser]: {
    kind: WorkspaceSpaceKind.Browser,
    labelKey: 'workspace.browserSite',
    hintKey: 'workspace.browserSiteHint',
    startTitleKey: 'workspace.browserStartTitle',
    supportsWorkspaceFiles: false,
  },
}

/** 工作区分类在切换器与添加菜单里的固定展示顺序。 */
export const WORKSPACE_SPACE_ORDER: readonly WorkspaceSpaceKind[] = [
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.Browser,
]

export function getWorkspaceSpaceDescriptor(kind: WorkspaceSpaceKind): WorkspaceSpaceDescriptor {
  return WORKSPACE_SPACE_DESCRIPTORS[kind]
}
