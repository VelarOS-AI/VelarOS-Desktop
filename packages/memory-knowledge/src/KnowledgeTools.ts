import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type { KnowledgeSourceKind } from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { KnowledgeReadCapability, KnowledgeWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** Knowledge 文档来源类型 schema，限制模型只能传后端支持的类型。 */
export const knowledgeSourceKindSchema = z.enum(['markdown', 'text', 'json', 'config', 'code'])

/** 解析有效 workspaceRoot；入参为空时回退到当前激活工作区。 */
export function resolveWorkspaceRoot(
  inputWorkspaceRoot: string | undefined,
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): string {
  const workspaceRoot =
    inputWorkspaceRoot?.trim() || ctx.system.getOverview().activeWorkspaceRoot || ''
  // knowledge 工具必须绑定明确工作区，否则会把不同项目的知识混在一起。
  if (workspaceRoot.isBlank) {
    throw new AppError('VALIDATION', '需要提供 workspaceRoot，或先激活当前工作区。')
  }

  return workspaceRoot
}
