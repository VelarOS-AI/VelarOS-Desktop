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

const ToolSurfaceProfileEnumValues = [...ToolSurfaceProfileIds] as [
  ToolSurfaceProfileId,
  ...ToolSurfaceProfileId[],
]

export const toolSurfaceProfileSchema = z.enum(ToolSurfaceProfileEnumValues)

export const switchToolSurfaceProfileSchema = z.object({
  profile: toolSurfaceProfileSchema.describe(
    parameterDescription({
      description: '要切换到的工具模式。',
      values: [
        'preset：只显示常用动作和少量参数。',
        'guided：显示清晰结构化参数。',
        'direct：显示完整工具参数。',
        'expert：开放 XML、脚本、批处理等高级入口。',
      ],
    })
  ),
  reason: z.string().trim().min(1).max(240).optional().describe(
    parameterDescription({
      description: '为什么当前任务需要这个工具模式。',
    })
  ),
})

export type SwitchToolSurfaceProfileInput = z.infer<typeof switchToolSurfaceProfileSchema>
