import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** 可查询/浏览的记忆类型 schema。 */
export const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

/** 语义召回记忆入参。 */
export type MemoryRecallInput = {
  query: string
  kinds?: MemoryKind[]
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

/** 浏览近期记忆入参。 */
export type BrowseMemoryInput = {
  kind?: MemoryKind
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

/** 按实体名查记忆入参。 */
export type LookupEntityInput = {
  name: string
  entity_type?: string
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

export interface MemoryRecallScope {
  workspaceRoot?: string
  taskKey?: string
}

/** rich-output 侧返回的紧凑记忆结构。 */
export interface RichMemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  createdAt: number
  updatedAt: number
  score?: number
  snippet?: string
}

/** 将普通 MemoryRecord 或搜索结果统一压缩成工具输出结构。 */
export function compactMemory(memory: MemoryRecord | MemorySearchResult): RichMemoryRecord {
  const search = memory as MemorySearchResult
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    summary: memory.summary,
    content: memory.content,
    source: memory.source,
    tags: memory.tags,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: isNumber(search.score) ? search.score : undefined,
    snippet: isString(search.snippet) ? search.snippet : undefined,
  }
}

export function shouldDefaultWorkspaceScope(kinds: MemoryKind[] | undefined): boolean {
  return (
    !!kinds?.length &&
    kinds.every(
      (kind) =>
        kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
    )
  )
}

export function resolveMemoryRecallScope(
  input: { kinds?: MemoryKind[]; workspaceRoot?: string; taskKey?: string },
  ctx: Parameters<VelaTool<MemoryRecallInput>['execute']>[1]
): MemoryRecallScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const activeWorkspaceRoot = shouldDefaultWorkspaceScope(input.kinds)
    ? (ctx.system.getOverview().activeWorkspaceRoot?.trim() ?? '')
    : ''
  const workspaceRoot = explicitWorkspaceRoot || activeWorkspaceRoot
  const taskKey = input.taskKey?.trim()

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}
