
import {
  ToolSurfaceProfileDefinitions,
} from '@shared/constants/toolSurfaceProfiles'

import { defineVelaTool } from '../../ToolTypes'

import type { SwitchToolSurfaceProfileInput } from './ToolSurfaceProfiles'
import { switchToolSurfaceProfileSchema } from './ToolSurfaceProfiles'

const switchToolSurfaceProfile = defineVelaTool<SwitchToolSurfaceProfileInput>({
  name: 'switch_tool_surface_profile',
  role: 'control',
  category: 'general',
  summary: '切换后续请求使用的工具参数模式。',
  suitable: ['当前工具参数太复杂或太受限，需要调整同一批可见工具的参数复杂度。'],
  forbidden: ['不要用它启用新工具、开启插件或跳过权限批准。'],
  usage: ['传 profile；可传 reason 说明切换原因。'],
  examples: [{ profile: "direct", reason: "需要完整编辑参数" }],
  notes: ['只影响后续模型请求的工具 schema 表面。'],
  schema: switchToolSurfaceProfileSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ profile, reason }, ctx) => {
    const previousProfile = ctx.codingSession.getToolSurfaceProfile()
    const activeProfile = ctx.codingSession.setToolSurfaceProfile(profile, reason)
    const definition = ToolSurfaceProfileDefinitions[activeProfile]

    return {
      changed: activeProfile !== previousProfile,
      previousProfile,
      activeProfile,
      label: definition.label,
      reason: toNullable(reason),
      message:
        activeProfile === profile
          ? `工具模式已切换为 ${definition.label}；后续模型请求会使用该模式的工具参数。`
          : `当前运行时未能切换工具模式，仍为 ${ToolSurfaceProfileDefinitions[previousProfile].label}。`,
    }
  },
})
const toolSurfaceProfilesTools = {
  switch_tool_surface_profile: switchToolSurfaceProfile,
}

export { toolSurfaceProfilesTools }
