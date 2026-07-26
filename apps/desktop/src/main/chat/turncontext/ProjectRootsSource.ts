import { isEmpty } from '@velaros-ai/core'
import type { TurnContextAnchor, TurnContextDeltaSource } from '@velaros-ai/core/types'
import { TurnContextProcessGeneration } from '@velaros-ai/core/utils/TurnContextLedger'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

interface ProjectRootsSourceDeps {
  /** 会话是否有活跃项目根(project 空间信号)。 */
  hasActiveProjectRoot: (sessionId: string) => boolean
  /** 同步读取会话的工作区根注册表(纯内存,不许 IO)。 */
  listRoots: (sessionId: string) => WorkspaceRootEntry[]
}

const MaxInlineRootAnchors = 5

/**
 * 项目工作区 roots anchors-only source。
 *
 * 实证(288 会话审计):48% 会话开局用 1-2 个 roundtrip 查询工作区根/get_project_info
 * 查纯静态信息。把活跃根+注册根直接作为 anchors 随首条消息注入 <environment-context>,
 * 模型开局即知"我在哪个项目、还有哪些根",探测仪式整段省掉。
 */
export function createProjectRootsSource(deps: ProjectRootsSourceDeps): TurnContextDeltaSource {
  return {
    id: 'workspace.project-roots',
    scopes: [WorkspaceSpaceKind.Project],
    peekCached: (input) => ({
      generation: TurnContextProcessGeneration,
      headSeq: 1,
      tailSeq: 0,
      deltas: [],
      anchors: buildAnchors(deps, input.sessionId),
    }),
  }
}

function buildAnchors(deps: ProjectRootsSourceDeps, sessionId: string): TurnContextAnchor[] {
  if (!deps.hasActiveProjectRoot(sessionId)) return []

  const roots = deps.listRoots(sessionId)
  if (isEmpty(roots)) return []

  const active = roots.find((entry) => entry.active)
  const others = roots.filter((entry) => !entry.active)
  const anchors: TurnContextAnchor[] = []

  if (active) {
    anchors.push({
      sourceId: 'workspace.project-roots',
      key: 'active-root',
      text: `当前活跃项目根：${active.path}${active.exists ? '' : '（目录当前不存在）'}。已确认，无需再次查询工作区根。`,
    })
  }

  if (!isEmpty(others)) {
    const shown = others.slice(0, MaxInlineRootAnchors)
    const suffix = others.length > shown.length ? ` 等 ${others.length} 个` : ''
    anchors.push({
      sourceId: 'workspace.project-roots',
      key: 'registered-roots',
      text: `其他已注册项目根：${shown.map((entry) => entry.path).join('、')}${suffix}。`,
    })
  }

  return anchors
}
