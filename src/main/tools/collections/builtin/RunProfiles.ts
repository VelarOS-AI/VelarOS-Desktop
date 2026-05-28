import { z } from 'zod'

import { RunProfileDefinitions, RunProfileSelectionIds } from '@shared/constants/runProfiles'
import type { RunProfileSelectionId } from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const RunProfileSelectionEnumValues = [...RunProfileSelectionIds] as [
  RunProfileSelectionId,
  ...RunProfileSelectionId[],
]

export const runProfileSchema = z.enum(RunProfileSelectionEnumValues)

export const switchRunProfileSchema = z.object({
  profile: runProfileSchema.describe(
    parameterDescription({
      description: '要切换到的运行模式。',
      values: [
        'auto：按模型上下文窗口自动选择。',
        'tiny：压缩到最小工具和提示词预算。',
        'compact：节省上下文，保留常用能力。',
        'balanced：稳定默认模式。',
        'expanded：面向大上下文和实验流程。',
      ],
    })
  ),
  reason: z.string().trim().min(1).max(240).optional().describe(
    parameterDescription({
      description: '为什么当前任务需要这个运行模式。',
    })
  ),
})

export type SwitchRunProfileInput = z.infer<typeof switchRunProfileSchema>
