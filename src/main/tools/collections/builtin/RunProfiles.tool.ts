
import { RunProfileDefinitions } from '@velaros/core/constants/runProfiles'

import { defineVelaTool } from '../../ToolTypes'

import type { SwitchRunProfileInput } from './RunProfiles'
import { switchRunProfileSchema } from './RunProfiles'

type RunProfileSelectionId = SwitchRunProfileInput['profile']

function getRunProfileLabel(profile: RunProfileSelectionId): string {
  return profile === 'auto' ? 'Auto' : RunProfileDefinitions[profile].label
}

const switchRunProfile = defineVelaTool<SwitchRunProfileInput>({
  name: 'switch_run_profile',
  role: 'execute',
  category: 'general',
  summary: '切换后续请求使用的综合运行模式。',
  suitable: ['当前模式的工具暴露、提示词预算或默认行为不足以完成任务。'],
  forbidden: ['不要用它开启 Browser/Office 等插件或跳过权限批准。'],
  usage: ['传 profile；可传 reason 说明切换原因。'],
  examples: [{ profile: "expanded", reason: "需要更大上下文" }],
  notes: ['会影响后续请求的工具暴露、提示词预算和运行默认值；临时诊断切换完成后应按返回的 restoreHint.profile 切回。'],
  schema: switchRunProfileSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ profile, reason }, ctx) => {
    const previousProfile = ctx.codingSession.getRunProfile()
    const activeProfile = ctx.codingSession.setRunProfile(profile, reason)
    const label = getRunProfileLabel(activeProfile)
    const previousLabel = getRunProfileLabel(previousProfile)
    const changed = activeProfile !== previousProfile
    const currentRestoreTarget = ctx.codingSession.getRunProfileRestoreTarget?.() ?? null
    const nextRestoreTarget = changed
      ? currentRestoreTarget === activeProfile
        ? null
        : currentRestoreTarget ?? previousProfile
      : currentRestoreTarget
    const restoreTarget = ctx.codingSession.setRunProfileRestoreTarget
      ? ctx.codingSession.setRunProfileRestoreTarget(nextRestoreTarget)
      : changed
        ? previousProfile
        : null
    const restoreHint = restoreTarget && restoreTarget !== activeProfile
      ? {
          profile: restoreTarget,
          command: `switch_run_profile({ profile: "${restoreTarget}" })`,
        }
      : null
    const restoreLabel = restoreHint ? getRunProfileLabel(restoreHint.profile) : null

    return {
      changed,
      previousProfile,
      activeProfile,
      label,
      reason: toNullable(reason),
      restoreHint,
      message:
        activeProfile === profile
          ? `运行模式已切换为 ${label}；后续模型请求会按该模式调整工具、提示词和运行默认值。${
              restoreHint
                ? ` 如本次只是临时诊断，结束前请切回 ${restoreLabel}：${restoreHint.command}。`
                : ''
            }`
          : `当前运行时未能切换运行模式，仍为 ${previousLabel}。`,
    }
  },
})
const runProfilesTools = {
  switch_run_profile: switchRunProfile,
}

export { runProfilesTools }
