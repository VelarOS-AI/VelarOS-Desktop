import {
  type CodingSessionMemoryCandidate,
  CodingSessionTracker as RuntimeCodingSessionTracker,
} from '@velaros/agent-runtime'

import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'

import { ToolCategoryToolNames } from '../tools/ToolCollections'
import {
  normalizeWorkspaceRelativePath,
  WorkspaceKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { DesktopPromptFeaturePolicy } from './PromptFeaturePolicy'

/** 桌面端编码会话追踪器，负责注入工具分类和提示特性策略。 */
class CodingSessionTracker extends RuntimeCodingSessionTracker {
  constructor(
    initialCategories?: ToolCategoryId[],
    initialPromptFeatures?: ChatPromptFeatureId[],
    initialApprovedCategories?: ToolCategoryId[],
    freshAutoApprovedCategories?: ToolCategoryId[]
  ) {
    super(
      initialCategories,
      initialPromptFeatures,
      initialApprovedCategories,
      freshAutoApprovedCategories,
      {
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export type { CodingSessionMemoryCandidate }
export { CodingSessionTracker }
