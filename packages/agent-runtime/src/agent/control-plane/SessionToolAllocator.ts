import { isHiddenToolSpaceToolName } from '@velaros/core/constants/residentTools'
import { AppError } from '@velaros/core/error'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'
import { parseStructuredToolDescription } from '@velaros/core/utils/ToolDescription'

type ToolAllocatorOperation =
  | 'read'
  | 'edit'
  | 'execute'
  | 'web'
  | 'browser'
  | 'office'
  | 'memory'
  | 'knowledge'
  | 'system'
  | 'code-intelligence'
  | 'workspace'

interface ToolAllocatorRequest {
  intent: string
  operations: readonly ToolAllocatorOperation[]
  targets?: readonly string[]
  reason: string
}

interface ToolAllocatorCategory<TTool extends { name: string } = ToolDescriptor> {
  category: { id: ToolCategoryId } & Record<string, unknown>
  tools: readonly TTool[]
}

type ToolAllocatorDenialCode =
  | 'not_implemented'
  | 'role_blocked'
  | 'missing_workspace'
  | 'request_fuse_tripped'

interface ToolAllocatorDeniedRequest {
  operation: ToolAllocatorOperation
  categoryId: ToolCategoryId
  code: ToolAllocatorDenialCode
  message: string
}

interface ToolAllocatorFuseState {
  tripped: boolean
  message?: string
}

interface ToolAllocatorCatalogCategory {
  id: ToolCategoryId
  toolNames: string[]
}

interface ToolAllocatorCatalogTool {
  name: string
  categoryId: ToolCategoryId
  usage: string
}

interface ToolAllocatorCatalog {
  categories: ToolAllocatorCatalogCategory[]
  tools: ToolAllocatorCatalogTool[]
}

interface ToolAllocatorAdvisorInput {
  turn: number
  latestUserText: string
  requests: readonly ToolAllocatorRequest[]
  catalog: ToolAllocatorCatalog
  enabledToolCategoryIds: readonly ToolCategoryId[]
  allowedToolCategoryIds: readonly ToolCategoryId[]
  hasWorkspaceRoot: boolean
}

interface ToolAllocatorAdvisorResult {
  grantedCategoryIds?: readonly ToolCategoryId[]
  grantedToolNames?: readonly string[]
  message?: string
}

type ToolAllocatorAdvisorOutput = LooseOptional<ToolAllocatorAdvisorResult>

type ToolAllocatorAdvisor = (
  input: ToolAllocatorAdvisorInput
) => Promise<ToolAllocatorAdvisorOutput> | ToolAllocatorAdvisorOutput

interface ToolAllocatorAdvisorState {
  called: boolean
  message?: string
  error?: string
}

interface SessionToolAllocatorPlanInput<TTool extends { name: string } = ToolDescriptor> {
  turn: number
  latestUserText: string
  requests: readonly ToolAllocatorRequest[]
  runtimeToolCategories: ReadonlyArray<ToolAllocatorCategory<TTool>>
  catalogToolCategories?: ReadonlyArray<ToolAllocatorCategory<TTool>>
  enabledToolCategoryIds: readonly ToolCategoryId[]
  allowedToolCategoryIds: readonly ToolCategoryId[]
  hasWorkspaceRoot: boolean
}

interface SessionToolAllocatorPlan {
  baselineToolNames: string[]
  grantedCategoryIds: ToolCategoryId[]
  grantedToolNames: string[]
  deniedRequests: ToolAllocatorDeniedRequest[]
  fuse: ToolAllocatorFuseState
  advisor: ToolAllocatorAdvisorState
  message: string
}

interface ToolAllocatorRuntimeIndex<TTool extends { name: string }> {
  categoryMap: Map<ToolCategoryId, TTool[]>
  toolCategoryMap: Map<string, ToolCategoryId>
  toolNames: Set<string>
}

interface ToolAllocatorAdvisorCatalogIndex {
  catalog: ToolAllocatorCatalog
  toolCategoryMap: Map<string, ToolCategoryId>
}

interface SessionToolAllocatorOptions {
  baselineToolNames?: readonly string[]
  unresolvedRequestFuseThreshold?: number
  advisor?: ToolAllocatorAdvisor
}

const DefaultToolAllocatorBaselineToolNames = [
  'tool_request',
  'tool_list_names',
  'workspace_roots',
  'show_user_action_cards',
  'switch_run_profile',
  'run_command',
] as const

const WorkspaceRootRequiredCategories = new Set<ToolCategoryId>([
  'office',
  'workspace',
  'workspace-inspect',
  'workspace-edit',
  'workspace-execute',
  'code-intelligence',
])

function createDeniedRequest(input: {
  operation: ToolAllocatorOperation
  categoryId: ToolCategoryId
  code: ToolAllocatorDenialCode
  message: string
}): ToolAllocatorDeniedRequest {
  return {
    operation: input.operation,
    categoryId: input.categoryId,
    code: input.code,
    message: input.message,
  }
}

const OperationCategoryMap = {
  read: ['workspace-inspect'],
  edit: ['workspace-edit'],
  execute: ['workspace-execute'],
  web: ['web'],
  browser: ['browser'],
  office: ['office'],
  memory: ['memory'],
  knowledge: ['knowledge'],
  system: ['system-control'],
  'code-intelligence': ['code-intelligence'],
  workspace: ['workspace-inspect', 'workspace-edit', 'workspace-execute'],
} satisfies Record<ToolAllocatorOperation, readonly ToolCategoryId[]>

function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set(values)]
}

function uniqueToolCategoryIds(values: Iterable<ToolCategoryId>): ToolCategoryId[] {
  return [...new Set(values)]
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function categoriesForOperation(operation: ToolAllocatorOperation): readonly ToolCategoryId[] {
  return OperationCategoryMap[operation] as readonly ToolCategoryId[]
}

class SessionToolAllocator {
  private readonly baselineToolNames: readonly string[]
  private readonly unresolvedRequestFuseThreshold: number
  private readonly advisor?: ToolAllocatorAdvisor
  private readonly unresolvedRequestCounts = new Map<string, number>()

  constructor(options: SessionToolAllocatorOptions = {}) {
    this.baselineToolNames = options.baselineToolNames ?? DefaultToolAllocatorBaselineToolNames
    this.unresolvedRequestFuseThreshold = Math.max(
      1,
      options.unresolvedRequestFuseThreshold ?? 3
    )
    this.advisor = options.advisor
  }

  public async plan<TTool extends { name: string } = ToolDescriptor>(
    input: SessionToolAllocatorPlanInput<TTool>
  ): Promise<SessionToolAllocatorPlan> {
    const runtimeIndex = this.buildRuntimeToolIndex(input.runtimeToolCategories)
    const runtimeCategoryMap = runtimeIndex.categoryMap
    const runtimeToolCategoryMap = runtimeIndex.toolCategoryMap
    const runtimeToolNames = runtimeIndex.toolNames
    const baselineToolNames = this.baselineToolNames.filter(
      (toolName) =>
        runtimeToolNames.has(toolName) && !isHiddenToolSpaceToolName(toolName)
    )
    const allowedCategoryIds = new Set(input.allowedToolCategoryIds)
    const enabledCategoryIds = new Set(input.enabledToolCategoryIds)
    const grantedCategoryIds: ToolCategoryId[] = []
    const advisorGrantedToolNames: string[] = []
    const deniedRequests: ToolAllocatorDeniedRequest[] = []
    let fuse: ToolAllocatorFuseState = { tripped: false }
    let catalogToolCategoryMap: ReadonlyMap<string, ToolCategoryId> = new Map()
    let advisorResult: Nullable<ToolAllocatorAdvisorResult> = null
    let advisorState: ToolAllocatorAdvisorState = { called: false }

    if (this.advisor) {
      const advisorCatalogCategories = input.catalogToolCategories ?? input.runtimeToolCategories
      const advisorCatalogIndex = this.buildAdvisorCatalogIndex(advisorCatalogCategories)
      catalogToolCategoryMap = advisorCatalogIndex.toolCategoryMap
      const advisor = await this.invokeAdvisor({
        turn: input.turn,
        latestUserText: input.latestUserText,
        requests: input.requests,
        catalog: advisorCatalogIndex.catalog,
        enabledToolCategoryIds: input.enabledToolCategoryIds,
        allowedToolCategoryIds: input.allowedToolCategoryIds,
        hasWorkspaceRoot: input.hasWorkspaceRoot,
      })
      advisorResult = advisor.result
      advisorState = advisor.state
    }

    for (const request of input.requests) {
      const requestedCategories = this.resolveRequestedCategories(request)
      const requestDeniedBefore = deniedRequests.length

      for (const categoryId of requestedCategories) {
        const operation = this.resolveOperationForCategory(request, categoryId)
        const denial = this.resolveCategoryDenial({
          operation,
          categoryId,
          runtimeCategoryMap,
          allowedCategoryIds,
          hasWorkspaceRoot: input.hasWorkspaceRoot,
        })
        if (denial) {
          deniedRequests.push(denial)
          continue
        }
        if (!enabledCategoryIds.has(categoryId) || !grantedCategoryIds.includes(categoryId)) {
          grantedCategoryIds.push(categoryId)
        }
      }

      const requestProducedDenial = deniedRequests.length > requestDeniedBefore
      if (requestProducedDenial) {
        const signature = this.buildRequestSignature(request)
        const count = (this.unresolvedRequestCounts.get(signature) ?? 0) + 1
        this.unresolvedRequestCounts.set(signature, count)
        if (count >= this.unresolvedRequestFuseThreshold) {
          fuse = {
            tripped: true,
            message: `工具分配器已拦截重复申请：同一未解决能力连续 ${count} 次申请仍未满足，请停止重复申请并排查沟通或运行态前置条件。`,
          }
          deniedRequests.push(
            ...requestedCategories.map((categoryId) => ({
              operation: this.resolveOperationForCategory(request, categoryId),
              categoryId,
              code: 'request_fuse_tripped' as const,
              message: fuse.message ?? '工具申请熔断。',
            }))
          )
        }
        continue
      }

      if (requestedCategories.isEmpty) continue

      this.unresolvedRequestCounts.delete(this.buildRequestSignature(request))
    }

    for (const categoryId of advisorResult?.grantedCategoryIds ?? []) {
      const denial = this.resolveCategoryDenial({
        operation: this.resolveOperationForCategoryGrant(categoryId),
        categoryId,
        runtimeCategoryMap,
        allowedCategoryIds,
        hasWorkspaceRoot: input.hasWorkspaceRoot,
      })
      if (denial) {
        deniedRequests.push(denial)
        continue
      }
      grantedCategoryIds.push(categoryId)
    }

    for (const toolName of advisorResult?.grantedToolNames ?? []) {
      const runtimeCategoryId = runtimeToolCategoryMap.get(toolName)
      const catalogCategoryId = catalogToolCategoryMap.get(toolName)
      if (!runtimeCategoryId) {
        const categoryAlreadyDenied = catalogCategoryId
          ? deniedRequests.some(
              (denied) =>
                denied.categoryId === catalogCategoryId && denied.code === 'not_implemented'
            )
          : false
        if (catalogCategoryId && !categoryAlreadyDenied) {
          deniedRequests.push({
            operation: this.resolveOperationForCategoryGrant(catalogCategoryId),
            categoryId: catalogCategoryId,
            code: 'not_implemented',
            message: `当前运行态没有注册 ${toolName} 工具。`,
          })
        }
        continue
      }
      const denial = this.resolveCategoryDenial({
        operation: this.resolveOperationForCategoryGrant(runtimeCategoryId),
        categoryId: runtimeCategoryId,
        runtimeCategoryMap,
        allowedCategoryIds,
        hasWorkspaceRoot: input.hasWorkspaceRoot,
      })
      if (denial) {
        deniedRequests.push(denial)
        continue
      }
      advisorGrantedToolNames.push(toolName)
      grantedCategoryIds.push(runtimeCategoryId)
    }

    const uniqueDeniedRequests = this.dedupeDeniedRequests(deniedRequests)
    const grantedToolNameCandidates = [...baselineToolNames]
    for (const categoryId of grantedCategoryIds) {
      for (const tool of runtimeCategoryMap.get(categoryId) ?? []) {
        grantedToolNameCandidates.push(tool.name)
      }
    }
    grantedToolNameCandidates.push(...advisorGrantedToolNames)
    const grantedToolNames = uniqueStrings(grantedToolNameCandidates)

    return {
      baselineToolNames,
      grantedCategoryIds: fuse.tripped ? [] : uniqueToolCategoryIds(grantedCategoryIds),
      grantedToolNames: fuse.tripped ? baselineToolNames : grantedToolNames,
      deniedRequests: uniqueDeniedRequests,
      fuse,
      advisor: advisorState,
      message: this.buildMessage({
        grantedCategoryIds,
        deniedRequests: uniqueDeniedRequests,
        fuse,
      }),
    }
  }

  private buildRuntimeToolIndex<TTool extends { name: string }>(
    categories: ReadonlyArray<ToolAllocatorCategory<TTool>>
  ): ToolAllocatorRuntimeIndex<TTool> {
    const categoryMap = new Map<ToolCategoryId, TTool[]>()
    const toolCategoryMap = new Map<string, ToolCategoryId>()
    const toolNames = new Set<string>()

    for (const category of categories) {
      const visibleTools: TTool[] = []
      for (const tool of category.tools) {
        if (isHiddenToolSpaceToolName(tool.name)) {
          continue
        }
        visibleTools.push(tool)
        toolCategoryMap.set(tool.name, category.category.id)
        toolNames.add(tool.name)
      }
      categoryMap.set(category.category.id, visibleTools)
    }

    return { categoryMap, toolCategoryMap, toolNames }
  }

  private buildAdvisorCatalogIndex<TTool extends { name: string }>(
    categories: ReadonlyArray<ToolAllocatorCategory<TTool>>
  ): ToolAllocatorAdvisorCatalogIndex {
    const catalogCategories: ToolAllocatorCatalogCategory[] = []
    const catalogTools: ToolAllocatorCatalogTool[] = []
    const toolCategoryMap = new Map<string, ToolCategoryId>()

    for (const entry of categories) {
      const toolNames: string[] = []
      for (const tool of entry.tools) {
        if (isHiddenToolSpaceToolName(tool.name)) {
          continue
        }
        const descriptor = tool as Partial<ToolDescriptor> & { name: string }
        toolNames.push(descriptor.name)
        toolCategoryMap.set(descriptor.name, entry.category.id)
        catalogTools.push({
          name: descriptor.name,
          categoryId: entry.category.id,
          usage: this.describeToolUsage(descriptor),
        })
      }
      catalogCategories.push({
        id: entry.category.id,
        toolNames,
      })
    }

    return {
      catalog: {
        categories: catalogCategories,
        tools: catalogTools,
      },
      toolCategoryMap,
    }
  }

  private describeToolUsage(descriptor: Partial<ToolDescriptor> & { name: string }): string {
    const parsed = descriptor.description
      ? parseStructuredToolDescription(descriptor.description)
      : null
    return (
      parsed?.suitable[0] ??
      parsed?.description ??
      descriptor.description?.trim() ??
      descriptor.name
    )
  }

  private async invokeAdvisor(
    input: ToolAllocatorAdvisorInput
  ): Promise<{ result: Nullable<ToolAllocatorAdvisorResult>; state: ToolAllocatorAdvisorState }> {
    if (!this.advisor) return { result: null, state: { called: false } }
    try {
      const result = toNullable(await this.advisor(input))
      const message = toNullable(result?.message)
      return {
        result,
        state: {
          called: true,
          message: toOptional(message),
        },
      }
    } catch (error) {
      return {
        result: null,
        state: {
          called: true,
          message: '工具分配器 advisor 调用失败，已退回确定性策略。',
          error: AppError.getMessage(error),
        },
      }
    }
  }

  private resolveRequestedCategories(request: ToolAllocatorRequest): ToolCategoryId[] {
    return uniqueToolCategoryIds(
      request.operations.flatMap((operation) => categoriesForOperation(operation))
    )
  }

  private resolveOperationForCategory(
    request: ToolAllocatorRequest,
    categoryId: ToolCategoryId
  ): ToolAllocatorOperation {
    return (
      request.operations.find((operation) => categoriesForOperation(operation).includes(categoryId)) ??
      request.operations[0] ??
      'workspace'
    )
  }

  private resolveOperationForCategoryGrant(categoryId: ToolCategoryId): ToolAllocatorOperation {
    for (const operation of Object.keys(OperationCategoryMap) as ToolAllocatorOperation[]) {
      if (categoriesForOperation(operation).includes(categoryId)) return operation
    }
    return 'workspace'
  }

  private resolveCategoryDenial<TTool extends { name: string }>(input: {
    operation: ToolAllocatorOperation
    categoryId: ToolCategoryId
    runtimeCategoryMap: ReadonlyMap<ToolCategoryId, readonly TTool[]>
    allowedCategoryIds: ReadonlySet<ToolCategoryId>
    hasWorkspaceRoot: boolean
  }): Nullable<ToolAllocatorDeniedRequest> {
    const roleBlocked = !input.allowedCategoryIds.has(input.categoryId)
    if (roleBlocked) return createDeniedRequest({
      operation: input.operation,
      categoryId: input.categoryId,
      code: 'role_blocked',
      message: `当前角色不允许 ${input.categoryId} 分类工具。`,
    })

    const tools = input.runtimeCategoryMap.get(input.categoryId) ?? []
    if (!tools.length) return createDeniedRequest({
      operation: input.operation,
      categoryId: input.categoryId,
      code: 'not_implemented',
      message: `当前运行态没有注册 ${input.categoryId} 分类工具。`,
    })

    const missingWorkspaceRoot =
      WorkspaceRootRequiredCategories.has(input.categoryId) && !input.hasWorkspaceRoot
    if (missingWorkspaceRoot) return createDeniedRequest({
      operation: input.operation,
      categoryId: input.categoryId,
      code: 'missing_workspace',
      message: `${input.categoryId} 分类需要先进入工作区 root。`,
    })

    return null
  }

  private dedupeDeniedRequests(
    deniedRequests: readonly ToolAllocatorDeniedRequest[]
  ): ToolAllocatorDeniedRequest[] {
    const seen = new Set<string>()
    const result: ToolAllocatorDeniedRequest[] = []
    for (const denied of deniedRequests) {
      const key = [
        denied.operation,
        denied.categoryId,
        denied.code,
        denied.message,
      ].join('|')
      if (seen.has(key)) continue
      seen.add(key)
      result.push(denied)
    }
    return result
  }

  private buildRequestSignature(request: ToolAllocatorRequest): string {
    return [
      normalizeText(request.intent),
      request.operations.map((operation) => operation.trim()).sort().join(','),
      [...(request.targets ?? [])].map(normalizeText).sort().join(','),
    ].join('|')
  }

  private buildMessage(input: {
    grantedCategoryIds: readonly ToolCategoryId[]
    deniedRequests: readonly ToolAllocatorDeniedRequest[]
    fuse: ToolAllocatorFuseState
  }): string {
    if (input.fuse.tripped) return input.fuse.message ?? '工具申请已熔断。'
    const granted = uniqueToolCategoryIds(input.grantedCategoryIds)
    if (granted.isEmpty && input.deniedRequests.isEmpty) return '工具分配器保留基础驻留工具，本轮没有额外发放。'
    const parts: string[] = []
    if (!granted.isEmpty) {
      parts.push(`已发放工具分类：${granted.join(', ')}。`)
    }
    if (!input.deniedRequests.isEmpty) {
      parts.push(
        `未发放：${input.deniedRequests
          .map((item) => `${item.categoryId}/${item.code}`)
          .join(', ')}。`
      )
    }
    return parts.join(' ')
  }
}

const sessionToolAllocator = new SessionToolAllocator()

export {
  DefaultToolAllocatorBaselineToolNames,
  SessionToolAllocator,
  sessionToolAllocator,
}
export type {
  SessionToolAllocatorOptions,
  SessionToolAllocatorPlan,
  SessionToolAllocatorPlanInput,
  ToolAllocatorAdvisor,
  ToolAllocatorAdvisorInput,
  ToolAllocatorAdvisorResult,
  ToolAllocatorAdvisorState,
  ToolAllocatorCatalog,
  ToolAllocatorCatalogCategory,
  ToolAllocatorCatalogTool,
  ToolAllocatorDeniedRequest,
  ToolAllocatorOperation,
  ToolAllocatorRequest,
}
