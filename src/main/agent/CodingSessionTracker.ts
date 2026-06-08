import { CodingSessionTracker as RuntimeCodingSessionTracker } from '@velaros/agent-runtime'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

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
        // 桌面特有：提示词特性 ↔ 工具分类映射、内核外部触达冷却、路径归一化。
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        memoryAutonomyEnabled: options.memoryAutonomyEnabled,
        thinkingDepth: options.thinkingDepth,
        allowedToolCategories: options.allowedToolCategories,
        deniedToolCategories: options.deniedToolCategories,
        toolSurfaceProfile: options.toolSurfaceProfile,
        runProfile: options.runProfile,
        activeToolCategories: options.activeToolCategories,
        toolNameLeaseTurns: options.toolNameLeaseTurns,
        maxTurnPlanningSnapshots: options.maxTurnPlanningSnapshots,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export { CodingSessionTracker }
