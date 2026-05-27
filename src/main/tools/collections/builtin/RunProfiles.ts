import { z } from 'zod'

import { RunProfileDefinitions, RunProfileSelectionIds } from '@shared/constants/runProfiles'
import type { RunProfileSelectionId } from '@shared/types'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const runProfileSchema = z.enum(
  RunProfileSelectionIds as unknown as [RunProfileSelectionId, ...RunProfileSelectionId[]]
)

const switchRunProfileSchema = z.object({
  profile: runProfileSchema.describe('要切换到的运行模式。'),
  reason: z.string().trim().min(1).max(240).optional().describe('为什么当前任务需要这个运行模式。'),
})

type SwitchRunProfileInput = z.infer<typeof switchRunProfileSchema>

const switchRunProfile: VelaTool<SwitchRunProfileInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '切换当前执行后续模型请求使用的综合运行模式。auto 按模型上下文窗口自动选择；tiny/compact 压缩工具和提示词；balanced 保持默认稳定体验；expanded 面向大上下文强模型并可自动开启部分非插件实验能力。' +
      '它会影响后续请求的工具暴露、提示词预算和运行默认值；不自动开启 Browser/Office 等插件，也不跳过权限批准。当前模式不够完成任务时，先说明原因再调用。',
  }),
  schema: switchRunProfileSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ profile, reason }, ctx) => {
    const previousProfile = ctx.codingSession.getRunProfile?.() ?? 'auto'
    const activeProfile = ctx.codingSession.setRunProfile?.(profile, reason) ?? previousProfile
    const label = activeProfile === 'auto' ? 'Auto' : RunProfileDefinitions[activeProfile].label
    const previousLabel =
      previousProfile === 'auto' ? 'Auto' : RunProfileDefinitions[previousProfile].label

    return {
      changed: activeProfile !== previousProfile,
      previousProfile,
      activeProfile,
      label,
      reason: toNullable(reason),
      message:
        activeProfile === profile
          ? `运行模式已切换为 ${label}；后续模型请求会按该模式调整工具、提示词和运行默认值。`
          : `当前运行时未能切换运行模式，仍为 ${previousLabel}。`,
    }
  },
}

export { switchRunProfile }
