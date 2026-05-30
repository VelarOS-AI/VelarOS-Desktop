import { isFalse, isFunction, isPlainObject } from '@velaros/core/typeGuards'
import { optionalWhen } from '@velaros/core/utils/optionalWhen'
import type { WorkspaceKernel } from '@velaros/workspace'
import { withApprovalContext } from '@velaros/workspace/velaros'

import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import {
  augmentPrepareEditSnapshotHints,
  augmentRevisionMismatchMessage,
  buildDiscoveryPreflight,
  buildEditPreflight,
  buildModelPreflightResult,
  buildToolErrorResult,
  requireKernel,
  runWorkspaceTool,
  transactionPreflightAdvisories,
  type WorkspaceSearchExcludePreset,
} from './KernelToolShared'
import type { VelaTool, WorkspaceToolContext } from './Types'

export interface WorkspaceToolRunContext<TInput extends Record<string, any>> {
  input: TInput
  ctx: WorkspaceToolContext
  kernel: WorkspaceKernel
}

export interface WorkspaceToolMiddlewareConfig<TInput extends Record<string, any>> {
  /** 工具名，用于错误归一与 preflight 文案。 */
  action: string
  /** 是否注入 kernel（默认 true）。 */
  kernel?: boolean
  /** 是否用 runWithDirectory 处理 input.cwd（默认 false）。 */
  directory?: boolean
  /** 是否经 runWorkspaceTool 归一错误（默认 true）。 */
  normalizeErrors?: boolean | { extra?: (input: TInput) => Record<string, any> }
  /** 捕获后补 revision 不一致提示；编辑类工具可再加 prepare 快照提示。 */
  revisionMismatchHints?: boolean | 'prepare'
  /** 写操作前请求工作区授权。 */
  mutation?: { operation: string }
  /** search/list_files 风险预检。 */
  discoveryPreflight?: boolean | ((input: TInput) => Parameters<typeof buildDiscoveryPreflight>[1])
  /** prepare/amend/commit 编辑风险预检。 */
  editPreflight?: boolean | ((input: TInput) => Parameters<typeof buildEditPreflight>[1])
  /** apply 事务级风险预检（confirmRisk 为 true 时跳过）。 */
  transactionPreflight?: boolean
  /** 写路径包 withApprovalContext。 */
  approval?: boolean
}

export interface DefineWorkspaceVelaToolOptions<TInput extends Record<string, any>> {
  description: string
  schema: VelaTool<TInput>['schema']
  permissions: VelaTool<TInput>['permissions']
  capabilities?: VelaTool<TInput>['capabilities']
  isConcurrencySafe?: VelaTool<TInput>['isConcurrencySafe']
  surfaces?: VelaTool<TInput>['surfaces']
  middleware?: WorkspaceToolMiddlewareConfig<TInput>
  execute: (run: WorkspaceToolRunContext<TInput>) => Promise<unknown>
}

function resolveErrorExtra<TInput extends Record<string, any>>(
  input: TInput,
  normalizeErrors: WorkspaceToolMiddlewareConfig<TInput>['normalizeErrors']
): Record<string, any> {
  if (isFalse(normalizeErrors) || !isPlainObject(normalizeErrors)) return {}
  return normalizeErrors.extra?.(input) ?? {}
}

function applyRevisionHints(
  error: unknown,
  revisionMismatchHints: WorkspaceToolMiddlewareConfig<any>['revisionMismatchHints']
) {
  if (!revisionMismatchHints) return
  augmentRevisionMismatchMessage(error)
  if (revisionMismatchHints === 'prepare') augmentPrepareEditSnapshotHints(error)
}

/** 用声明式中间件链构建 VelaTool，统一 abort/目录/kernel/错误归一/审批。 */
export function defineWorkspaceVelaTool<TInput extends Record<string, any>>(
  options: DefineWorkspaceVelaToolOptions<TInput>
) {
  const middleware = options.middleware
  const useKernel = middleware?.kernel ?? true
  const normalizeErrors = middleware?.normalizeErrors ?? true

  const execute = async (input: TInput, ctx: WorkspaceToolContext): Promise<unknown> => {
    ctx.abortSignal.throwIfAborted()

    if (middleware?.discoveryPreflight) {
      const preflightInput = isFunction(middleware.discoveryPreflight)
        ? middleware.discoveryPreflight(input)
        : (input as Parameters<typeof buildDiscoveryPreflight>[1])
      const preflight = buildDiscoveryPreflight(middleware.action, preflightInput)
      if (preflight) return preflight
    }

    if (middleware?.editPreflight) {
      const preflightInput = isFunction(middleware.editPreflight)
        ? middleware.editPreflight(input)
        : (input as unknown as Parameters<typeof buildEditPreflight>[1])
      const preflight = buildEditPreflight(middleware.action, preflightInput)
      if (preflight) return preflight
    }

    if (middleware?.mutation) {
      const denied = await prepareWorkspaceMutation(ctx, {
        cwd: (input as { cwd?: string }).cwd,
        operation: middleware.mutation.operation,
      })
      if (denied) return buildWorkspaceMutationSkippedResult(denied)
    }

    const runBody = async (): Promise<unknown> => {
      const kernel = useKernel ? await requireKernel(ctx) : await ctx.workspace.kernel()

      if (middleware?.transactionPreflight && !(input as { confirmRisk?: boolean }).confirmRisk) {
        const transactionId = (input as { transactionId?: string }).transactionId
        if (transactionId) {
          const advisories = transactionPreflightAdvisories(kernel.getTransaction(transactionId))
          if (!advisories.isEmpty) return buildModelPreflightResult(middleware.action, advisories)
        }
      }

      const run = () => options.execute({ input, ctx, kernel })

      if (middleware?.approval) {
        return withApprovalContext(
          {
            execution: ctx.execution!,
            abortSignal: ctx.abortSignal,
          },
          run
        )
      }
      return run()
    }

    const runScoped = async (): Promise<unknown> => {
      if (middleware?.directory) {
        return runWithDirectory(ctx, (input as { cwd?: string }).cwd, runBody)
      }
      return runBody()
    }

    if (!middleware || isFalse(normalizeErrors)) {
      try {
        return await runScoped()
      } catch (error) {
        applyRevisionHints(error, middleware?.revisionMismatchHints)
        if (isFalse(normalizeErrors)) throw error
        return buildToolErrorResult(
          middleware?.action ?? 'workspace',
          error,
          resolveErrorExtra(input, middleware?.normalizeErrors)
        )
      }
    }

    return runWorkspaceTool(
      middleware.action,
      runScoped,
      resolveErrorExtra(input, middleware.normalizeErrors),
      optionalWhen(middleware.revisionMismatchHints === 'prepare', {
        beforeErrorReturn: augmentPrepareEditSnapshotHints,
      })
    )
  }

  return {
    description: options.description,
    schema: options.schema,
    permissions: options.permissions,
    capabilities: options.capabilities,
    isConcurrencySafe: options.isConcurrencySafe,
    surfaces: options.surfaces,
    execute,
  }
}

export type { WorkspaceSearchExcludePreset }
