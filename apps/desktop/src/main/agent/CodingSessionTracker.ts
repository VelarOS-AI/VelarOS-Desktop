import { CodingSessionTracker as RuntimeCodingSessionTracker } from '@velaros-ai/agent-runtime'
import type { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros-ai/core/types'

import { ToolCategoryToolNames } from '../tools/ToolCollections'
import {
  normalizeWorkspaceRelativePath,
  WorkspaceKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { DesktopPromptFeaturePolicy } from './PromptFeaturePolicy'

interface DesktopCodingSessionTrackerOptions {
  memoryAutonomyEnabled?: boolean
  thinkingDepth?: ThinkingDepth
  allowedToolCategories?: ToolCategoryId[]
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
  activeToolCategories?: ToolCategoryId[]
  toolNameLeaseTurns?: number
  maxTurnPlanningSnapshots?: number
  deniedToolCategories?: readonly ToolCategoryId[]
  activeWorkspaceSpace?: WorkspaceSpaceKind
}

/** 桌面端编码会话追踪器：在 agent-runtime 基类之上注入桌面策略与工具分类映射。 */
class CodingSessionTracker extends RuntimeCodingSessionTracker {
  constructor(
    initialCategories?: ToolCategoryId[],
    initialPromptFeatures?: ChatPromptFeatureId[],
    initialApprovedCategories?: ToolCategoryId[],
    freshAutoApprovedCategories?: ToolCategoryId[],
    options: DesktopCodingSessionTrackerOptions = {}
  ) {
    super(
      initialCategories,
      initialPromptFeatures,
      initialApprovedCategories,
      freshAutoApprovedCategories,
      {
        ...options,
        // 桌面特有：提示词特性 ↔ 工具分类映射、内核外部触达冷却、路径归一化。
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export { CodingSessionTracker }
