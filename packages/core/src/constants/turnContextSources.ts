import type { TurnContextSourceId } from '../types/turnContext'

import { WorkspaceSpaceKind } from './workspaceSpaces'

/**
 * 环境回合上下文的空间白名单：每个 space 允许聚合哪些信号源。
 * v1 静态清单，不做相关性模型；镜像 toolSpacePolicy 的空间感知模式。
 */
export const TurnContextSourcesBySpace: Record<WorkspaceSpaceKind, readonly TurnContextSourceId[]> = {
  [WorkspaceSpaceKind.Project]: [
    'workspace.editor-focus',
    'workspace.editor-selection',
    'workspace.filesystem-touches',
    'workspace.project-roots',
    'task.lifecycle',
    'memory.recall',
  ],
  [WorkspaceSpaceKind.Browser]: [
    'browser.manual-activity',
    'browser.current-page',
    'task.lifecycle',
    'memory.recall',
  ],
  [WorkspaceSpaceKind.System]: ['task.lifecycle', 'memory.recall'],
  // 官网会话的上下文由厂商会话持有；Desktop 不自动注入本地回合上下文。
}

/** anchors 心跳：载体消息距今达到该 user 轮数即强制重发（防旧轮被注意力路由摘要化）。 */
export const TurnContextAnchorHeartbeatUserTurns = 10

/** 单次附加的 delta 上限；超出部分折叠成一行省略提示（source 内部 ring buffer 另有 maxlen）。 */
export const TurnContextAttachDeltaCap = 12

/**
 * 探测型工具清单：主指标 probe_calls_before_first_substantive_action 的分子。
 * 统计口径：每次用户发送后，首个实质动作（读目标内容/修改/执行/作答）之前的纯探测调用数；
 * 数据源为 velar hooks 事件流（agent 事件已带 toolName），离线聚合对比接入前后。
 */
export const TurnContextProbeToolNames: readonly string[] = [
  'workspace_roots',
  'list_files',
  'browser_get_page_state',
  'browser_list_page_targets',
  'tool_map',
]

export function isTurnContextSourceAllowedInSpace(
  sourceId: TurnContextSourceId,
  space: WorkspaceSpaceKind,
): boolean {
  return TurnContextSourcesBySpace[space].includes(sourceId)
}
