import { z } from 'zod'

import {
  DefaultToolSurfaceProfileId,
  ToolSurfaceProfileDefinitions,
  ToolSurfaceProfileIds,
} from '@shared/constants/toolSurfaceProfiles'
import type { ToolSurfaceProfileId } from '@shared/types'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const toolSurfaceProfileSchema = z.enum(
  ToolSurfaceProfileIds as unknown as [ToolSurfaceProfileId, ...ToolSurfaceProfileId[]]
)

const switchToolSurfaceProfileSchema = z.object({
  profile: toolSurfaceProfileSchema.describe('要切换到的工具模式。'),
  reason: z.string().trim().min(1).max(240).optional().describe('为什么当前任务需要这个工具模式。'),
})

type SwitchToolSurfaceProfileInput = z.infer<typeof switchToolSurfaceProfileSchema>

const switchToolSurfaceProfile: VelaTool<SwitchToolSurfaceProfileInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '切换当前执行后续模型请求使用的工具模式，只改变同一批已可见工具的参数复杂度，不启用新工具、不开启插件、也不跳过权限批准。' +
      'preset/simple 最省上下文，guided/standard 是默认结构化模式，direct/full 使用完整参数，expert/advanced 开放 XML/script/batch 等高级入口。' +
      '当当前工具参数太复杂或太受限时调用；切换后继续使用可见工具推进任务。',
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

export { switchToolSurfaceProfile }
