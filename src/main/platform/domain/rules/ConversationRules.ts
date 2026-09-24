import type { SerializedMessage, ActiveContextArtifact } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import type { GoalState } from '@velaros-ai/velaros/contracts'
import type { ConversationHostInstructionOptions, ConversationInput } from '../types/ConversationTypes'

/** 只投递本次用户输入；图片保持真实多模态数据，历史由 Platform 持有。 */
export function toConversationInput(message: SerializedMessage): ConversationInput {
  const text = message.textBlocks.join('\n\n')
  const images = message.imageAttachments?.map((image) => ({
    type: 'image-data' as const,
    data: image.data,
    mediaType: image.mediaType,
    label: image.filename,
  }))
  if (!text.trim() && !images?.length) throw new AppError('VALIDATION', '消息不能为空。')
  return { text, images, inputId: message.messageId }
}

/** 按本次执行模式提供任务说明和回复语言。 */
export function buildHostInstructions(options: ConversationHostInstructionOptions): string {
  const language = options.locale === 'en-US' ? 'English' : '简体中文'
  return [
    '你是 VelarOS 助手。',
    `面向用户的回复使用${language}；代码、命令、路径和专有名词保留必要的原文。`,
    ...(options.executionModes?.includes('goal')
      ? [
          '当前启用目标模式：持续推进活动目标并核验结果，完成或受阻时通过 goal.update 记录状态和实际依据。',
        ]
      : []),
    ...(options.executionModes?.includes('plan')
      ? [
          '当前启用计划模式：先列出可验证的步骤，再按计划继续执行，随进展更新步骤状态。',
          '用工作笔记保存计划，稳定键为 plan；记录验收条件、当前进展和阻碍。',
        ]
      : []),
  ].join('\n')
}

/** 保留当前目标卡片的显示合同，状态来源仅由 Platform 决定。 */
export function goalArtifact(
  sessionId: string,
  goal: Nullable<GoalState>
): Nullable<ActiveContextArtifact> {
  if (!goal) return null
  return {
    id: goal.id,
    kind: 'requirement',
    scope: 'session',
    sessionId,
    status:
      goal.status === 'removed'
        ? 'archived'
        : goal.status === 'active' || goal.status === 'paused'
          ? 'active'
          : 'completed',
    title: '目标',
    content: goal.objective,
    metadata: {
      goal: true,
      goalStatus: goal.status,
      goalRevision: goal.revision,
      reason: goal.reason,
    },
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt,
  }
}

/** 运行、待答复或排队中的输入都占用当前会话。 */
export function isRuntimeStatusBusy(status: {
  readonly running?: boolean
  readonly pendingPrompt?: boolean
  readonly queuedInputs?: number
}): boolean {
  return status.running === true || status.pendingPrompt === true || (status.queuedInputs ?? 0) > 0
}
