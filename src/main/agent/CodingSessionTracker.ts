import { CodingSessionTracker as RuntimeCodingSessionTracker } from '@velaros/agent-runtime'

import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@shared/types'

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
  suppressMemoryCategoryOnFast?: boolean
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
  activeToolCategories?: ToolCategoryId[]
}

/** 桌面端编码会话追踪器，负责注入工具分类和提示特性策略。 */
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
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        memoryAutonomyEnabled: options.memoryAutonomyEnabled,
        thinkingDepth: options.thinkingDepth,
        allowedToolCategories: options.allowedToolCategories,
        suppressMemoryCategoryOnFast: options.suppressMemoryCategoryOnFast,
        toolSurfaceProfile: options.toolSurfaceProfile,
        runProfile: options.runProfile,
        activeToolCategories: options.activeToolCategories,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export { CodingSessionTracker }
