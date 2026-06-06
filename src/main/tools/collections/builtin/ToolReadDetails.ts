import type { ToolSpacePage } from '@velaros/agent-runtime'

import type { ToolContext } from '../../ToolTypes'

interface ResolvedToolInputSchema {
  profileId: string
  description: string
  schema: unknown
}

function readToolInputSchema(
  ctx: ToolContext,
  card: ToolSpacePage
): Nullable<ResolvedToolInputSchema> {
  if (card.kind !== 'tool' || !ctx.describeToolInputSchema) return null

  return ctx.describeToolInputSchema(card.name)
}

function buildToolSchemaPreview(
  card: ToolSpacePage,
  resolvedSchema: Nullable<ResolvedToolInputSchema>,
  requestedSurface: Nullable<string>
) {
  return {
    schemaState: card.schemaState,
    surface: toNullable(resolvedSchema?.profileId ?? requestedSurface),
    hasAuthoritativeSchema: isPresent(resolvedSchema),
    note: isPresent(resolvedSchema)
      ? 'inputSchema 为真实参数结构；执行仍受 toolOsState、activation.dependencies、插件、workspace root 和审批状态约束。'
      : card.kind === 'tool'
        ? '当前注册表未返回 inputSchema；不要猜参数，先确认工具注册或换入后使用真实工具 schema。'
        : '非工具页没有 inputSchema；请读取其关联 tool 页。',
  }
}

function buildFullToolReadDetails(
  card: ToolSpacePage,
  resolvedSchema: Nullable<ResolvedToolInputSchema>
) {
  const oneShotGuidance = card.reflectEligible
    ? '需要偶发一次调用 loadable 工具时，先按 schema 构造参数再用 tool_reflect。'
    : 'reflectEligible=false 时不要使用 tool_reflect；先 tool_replace page-in，下一轮直接调用真实工具。'
  return {
    aliases: card.aliases,
    suitable: card.suitable,
    forbidden: card.forbidden,
    schemaDescription: toNullable(resolvedSchema?.description),
    readGuidance: [
      'inputSchema 是参数契约；执行仍以 toolOsState 和 activation.dependencies 为准，permissions 仅表示底层能力/风险标签。',
      oneShotGuidance,
      '需要连续调用时，用 tool_replace page-in 后下一轮直接调用真实工具。',
    ],
  }
}

export { buildFullToolReadDetails, buildToolSchemaPreview, readToolInputSchema }
export type { ResolvedToolInputSchema }
