import { z } from 'zod'

import type { ActiveContextArtifact } from '@velaros/core/types'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import {
  type ActiveDirectiveType,
  directiveTypeSchema,
  getDirectiveType,
  isActiveDirectiveArtifact,
  matchesDirectiveTitle,
} from './ActiveDirectives'

interface GoalConstraintReference {
  goalId: string
  constraintId: string
  title: Nullable<string>
}

function readGoalConstraintReferences(
  artifact: ActiveContextArtifact,
  idSet: ReadonlySet<string>
): GoalConstraintReference[] {
  const metadata = artifact.metadata
  if (!isObject(metadata)) return []

  const metadataRecord = metadata as Record<string, unknown>
  const constraints = metadataRecord.constraints
  if (!isTrue(metadataRecord.goal) || !Array.isArray(constraints)) return []

  return constraints.flatMap((constraint): GoalConstraintReference[] => {
    if (!isObject(constraint)) return []

    const constraintRecord = constraint as Record<string, unknown>
    const constraintId = constraintRecord.id
    if (typeof constraintId !== 'string') return []
    if (!idSet.has(constraintId)) return []

    const title = constraintRecord.title
    return [{
      goalId: artifact.id,
      constraintId,
      title: typeof title === 'string' ? title : null,
    }]
  })
}

function buildNoArchiveDiagnostic(
  input: { ids?: string[] },
  artifacts: ActiveContextArtifact[]
) {
  const requestedIds = input.ids ?? []
  const idSet = new Set(requestedIds)
  const goalConstraintReferences = idSet.size > 0
    ? artifacts.flatMap((artifact) => readGoalConstraintReferences(artifact, idSet))
    : []

  if (!goalConstraintReferences.isEmpty) return {
      reason: 'goal_constraint' as const,
      unmatchedIds: requestedIds,
      possibleGoalConstraintIds: goalConstraintReferences.map((reference) => reference.constraintId),
      goalConstraintReferences,
      message:
        '这些 id 匹配当前 goal.constraints，而不是 session-level active directive；archive_active_directive 只归档 metadata.directive=true 的 session directive。请用 update_goal 修改或移除目标 constraints。',
    }

  return {
    reason: 'no_matching_session_directive' as const,
    unmatchedIds: requestedIds,
    possibleGoalConstraintIds: [],
    goalConstraintReferences: [],
    message:
      '没有匹配到 active session directive；archive_active_directive 只处理 metadata.directive=true 的 session requirement。若要修改目标约束，请使用 update_goal。',
  }
}

const listActiveDirectives = defineVelaTool<Record<string, never>>({
  name: 'list_active_directives',
  role: 'inspect',
  category: 'general',
  summary: '列出当前 session 中仍然生效的用户活跃约束。',
  suitable: ['需要确认本 session 已固定的禁令、偏好、流程或需求约束。'],
  forbidden: ['不要把普通记忆或跨 session 偏好当成 active directive。'],
  usage: ['无需参数；只返回 metadata.directive=true 的 session 约束。'],
  examples: [{}],
  notes: ['用于取消或更新约束前的检查。'],
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'active',
      kinds: ['requirement'],
    })
    const directives = artifacts.filter(isActiveDirectiveArtifact)

    return {
      directives,
      count: directives.length,
    }
  },
})

const upsertActiveDirective = defineVelaTool<{
  id?: string
  title: string
  content: string
  directiveType: ActiveDirectiveType
  sourceMessageId?: string
}>({
  name: 'upsert_active_directive',
  role: 'control',
  category: 'general',
  summary: '把用户明确要求后续轮次固定遵守的约束写入当前 session。',
  suitable: ['用户明确说禁止、不要再、以后不要、本会话里不允许、固定这个约束。'],
  forbidden: ['不要因普通抱怨、一次性偏好或不确定表达自动写入。'],
  usage: ['只创建 session 级 directive；不要传 workspace/global scope。'],
  examples: [
    {
      title: '禁止自动重建索引',
      content: '不要自动批量重建索引。',
      directiveType: 'prohibition',
    },
  ],
  notes: ['用户取消后用 archive_active_directive 归档。'],
  schema: z.object({
    id: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe(
        parameterDescription({
          description: '可选稳定 ID；更新同一约束时复用。',
        })
      ),
    title: z
      .string()
      .min(1)
      .max(160)
      .describe(
        parameterDescription({
          description: '约束标题，简短描述用户固定的规则。',
        })
      ),
    content: z
      .string()
      .min(1)
      .max(1000)
      .describe(
        parameterDescription({
          description: '后续轮次必须遵守的具体约束内容。',
        })
      ),
    directiveType: directiveTypeSchema.describe(
      parameterDescription({
        description: '约束类型。',
        values: [
          'prohibition：禁令或不允许做的事。',
          'preference：用户偏好。',
          'process：执行流程要求。',
          'requirement：结果或行为需求。',
          'other：无法归类但用户明确要求固定。',
        ],
      })
    ),
    sourceMessageId: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe(
        parameterDescription({
          description: '触发该约束的用户消息 ID；没有时省略。',
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const directive = await ctx.activeContext.upsertActiveContextArtifact({
      id: input.id,
      kind: 'requirement',
      scope: 'session',
      status: 'active',
      title: input.title,
      content: input.content,
      sourceMessageId: input.sourceMessageId,
      metadata: {
        directive: true,
        directiveType: input.directiveType,
      },
    })

    return {
      directive,
      updated: true,
    }
  },
})

const archiveActiveDirective = defineVelaTool<{
  ids?: string[]
  title?: string
  directiveType?: ActiveDirectiveType
}>({
  name: 'archive_active_directive',
  role: 'control',
  category: 'general',
  summary: '取消当前 session 中一个或多个已固定的活跃约束。',
  suitable: ['用户明确说取消限制、不需要禁令、以后可以、刚才那条不要固定。'],
  forbidden: ['不要归档普通 active context；只处理 metadata.directive=true 的条目。'],
  usage: ['session directive；goal.constraints 用 update_goal。'],
  examples: [{ title: '禁止自动重建索引' }, { directiveType: 'prohibition' }],
  notes: ['归档 session directive；goal.constraints 用 update_goal。'],
  schema: z
    .object({
      ids: z
        .array(z.string().min(1).max(120))
        .min(1)
        .max(20)
        .optional()
        .describe(
          parameterDescription({
            description: '要归档的 directive id 列表。',
          })
        ),
      title: z
        .string()
        .min(1)
        .max(160)
        .optional()
        .describe(
          parameterDescription({
            description: '按标题包含匹配要取消的约束。',
          })
        ),
      directiveType: directiveTypeSchema.optional().describe(
        parameterDescription({
          description: '按约束类型匹配。',
        })
      ),
    })
    .refine((input) => !!input.ids?.length || !!input.title || !!input.directiveType, {
      message: '至少传 ids、title 或 directiveType 之一。',
    }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const idSet = new Set(input.ids ?? [])
    const title = input.title?.trim() || null
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'active',
      kinds: ['requirement'],
    })
    const matchingIds = artifacts
      .filter(isActiveDirectiveArtifact)
      .filter((artifact) => !idSet.size || idSet.has(artifact.id))
      .filter((artifact) => matchesDirectiveTitle(artifact, title))
      .filter(
        (artifact) => !input.directiveType || getDirectiveType(artifact) === input.directiveType
      )
      .map((artifact) => artifact.id)

    if (matchingIds.isEmpty) return {
        archivedIds: [],
        archivedCount: 0,
        directives: [],
        diagnostic: buildNoArchiveDiagnostic(input, artifacts),
      }

    const directives = await ctx.activeContext.archiveActiveContextArtifacts({
      ids: matchingIds,
    })

    return {
      archivedIds: matchingIds,
      archivedCount: matchingIds.length,
      directives,
    }
  },
})

const activeDirectiveTools = {
  list_active_directives: listActiveDirectives,
  upsert_active_directive: upsertActiveDirective,
  archive_active_directive: archiveActiveDirective,
}

export { activeDirectiveTools }
