import { z } from 'zod'

import {
  DefaultToolSurfaceProfileId,
  ToolSurfaceProfileDefinitions,
  ToolSurfaceProfileIds,
} from '@shared/constants/toolSurfaceProfiles'
import type { ToolSurfaceProfileId } from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { switchToolSurfaceProfileSchema, toolSurfaceProfileSchema } from './ToolSurfaceProfiles'
import type { SwitchToolSurfaceProfileInput } from './ToolSurfaceProfiles'

const switchToolSurfaceProfile: VelaTool<SwitchToolSurfaceProfileInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '切换后续请求使用的工具参数模式。',
    suitable: ['当前工具参数太复杂或太受限，需要调整同一批可见工具的参数复杂度。'],
    forbidden: ['不要用它启用新工具、开启插件或跳过权限批准。'],
    usage: ['传 profile；可传 reason 说明切换原因。'],
    examples: ['切到完整参数：switch_tool_surface_profile({ profile: "direct", reason: "需要完整编辑参数" })。'],
    notes: ['只影响后续模型请求的工具 schema 表面。'],
  }),
  schema: switchToolSurfaceProfileSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ profile, reason }, ctx) => {
    const previousProfile =
      ctx.codingSession.getToolSurfaceProfile?.() ?? DefaultToolSurfaceProfileId
    const activeProfile =
      ctx.codingSession.setToolSurfaceProfile?.(profile, reason) ?? previousProfile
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
}
const toolSurfaceProfilesTools = {
  switch_tool_surface_profile: switchToolSurfaceProfile,
}

export { toolSurfaceProfilesTools }
