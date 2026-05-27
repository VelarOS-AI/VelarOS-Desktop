import { z } from 'zod'

import { RunProfileDefinitions, RunProfileSelectionIds } from '@shared/constants/runProfiles'
import type { RunProfileSelectionId } from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { runProfileSchema, switchRunProfileSchema } from './RunProfiles'
import type { SwitchRunProfileInput } from './RunProfiles'

const switchRunProfile: VelaTool<SwitchRunProfileInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '切换后续请求使用的综合运行模式。',
    suitable: ['当前模式的工具暴露、提示词预算或默认行为不足以完成任务。'],
    forbidden: ['不要用它开启 Browser/Office 等插件或跳过权限批准。'],
    usage: ['传 profile；可传 reason 说明切换原因。'],
    examples: ['切到 expanded：switch_run_profile({ profile: "expanded", reason: "需要更大上下文" })。'],
    notes: ['会影响后续请求的工具暴露、提示词预算和运行默认值。'],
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
const runProfilesTools = {
  switch_run_profile: switchRunProfile,
}

export { runProfilesTools }
