import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import { z } from 'zod'
import {
  RequiredStringSchema,
  OptionalSessionRequestSchema,
  optionalSingle,
  single,
  withSession,
} from '../../adapters/ipc/schemaPrimitives'

import { isAbsolute, relative, resolve, sep } from 'node:path'
import type {
  WorkspaceSessionState,
  WorkspaceRootKind,
  WorkspaceRootResolution,
  WorkspaceResolvedRoot,
  WorkspaceRootResolutionSource,
  WorkspaceRootResolutionReason,
} from '../types/WorkspacesTypes'

/** 词法路径范围判断；真实文件读写边界由相应执行能力校验。 */
export function isSameOrChild(parentPath: string, childPath: string): boolean {
  const value = relative(resolve(parentPath), resolve(childPath))
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value))
}

/** 列出会话登记及执行作用域中的授权根。 */
export function listProjectWorkspaceAuthorizationRoots(state: WorkspaceSessionState): string[] {
  return [...state.roots, state.executionRootOverride, state.sandboxRootOverride]
    .filter((rootPath): rootPath is string => !!rootPath)
    .map((rootPath) => resolve(rootPath))
    .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
}

/** 加入当前成员的 scratch 写入范围。 */
export function listMutationWorkspaceAuthorizationRoots(state: WorkspaceSessionState): string[] {
  return [state.systemWorkspaceRoot, ...listProjectWorkspaceAuthorizationRoots(state)]
    .filter((rootPath): rootPath is string => !!rootPath)
    .map((rootPath) => resolve(rootPath))
    .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
}

/** 按路径段判断授权范围。 */
export function hasWorkspaceAuthorizationInRoots(
  rootPaths: string[],
  resolvedPath: string
): boolean {
  return rootPaths.some((rootPath) => isSameOrChild(rootPath, resolvedPath))
}

/** 合并并规范化工作区根。 */
export function mergeRoots(roots: string[], nextRootPath: string): string[] {
  return [...roots.map((rootPath) => resolve(rootPath)), nextRootPath].filter(
    (rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index
  )
}

/** 按工作区状态识别执行根的归属。 */
export function classifyRootKind(
  state: WorkspaceSessionState,
  path: Nullable<string>
): WorkspaceRootKind {
  if (!path) return 'detached'

  const resolvedPath = resolve(path)
  if (
    state.browserSiteContext &&
    isSameOrChild(state.browserSiteContext.workspaceRoot, resolvedPath)
  )
    return 'browser'

  if (state.sandboxRootOverride && isSameOrChild(state.sandboxRootOverride, resolvedPath))
    return 'sandbox'

  if (state.roots.some((rootPath) => isSameOrChild(rootPath, resolvedPath))) return 'project'

  if (state.systemWorkspaceRoot && isSameOrChild(state.systemWorkspaceRoot, resolvedPath))
    return 'system'

  return 'detached'
}

/** 仅解析根目录来源，不读取或创建目录。 */
export function resolveWorkspaceRootStateFromState(
  state: WorkspaceSessionState
): WorkspaceRootResolution {
  return {
    activeRoot: resolveActiveWorkspaceRoot(state),
    executionRoot: resolveExecutionWorkspaceRoot(state),
  }
}

/** 解析当前项目根。 */
export function resolveActiveWorkspaceRoot(state: WorkspaceSessionState): WorkspaceResolvedRoot {
  if (state.activeRoot)
    return createResolvedRoot(state, state.activeRoot, 'active-root', 'active-root-selected')

  return createResolvedRoot(state, null, 'none', 'root-unavailable')
}

/** 沙箱、显式执行根、项目和 scratch 按顺序生效。 */
export function resolveExecutionWorkspaceRoot(state: WorkspaceSessionState): WorkspaceResolvedRoot {
  if (state.sandboxRootOverride)
    return createResolvedRoot(
      state,
      state.sandboxRootOverride,
      'sandbox-root',
      'sandbox-root-override'
    )

  if (state.executionRootOverride) {
    if (isBrowserWorkspaceRoot(state, state.executionRootOverride))
      return createResolvedRoot(
        state,
        state.executionRootOverride,
        'browser-workspace',
        'browser-workspace-override'
      )

    return createResolvedRoot(
      state,
      state.executionRootOverride,
      'execution-root-override',
      'execution-root-override'
    )
  }

  const activeRoot = resolveActiveWorkspaceRoot(state)
  if (activeRoot.path) return activeRoot

  if (state.systemWorkspaceRoot) {
    // scratch 执行根惰性物化：状态初始化只记路径，首次真正作为执行根时才建目录。
    return createResolvedRoot(
      state,
      state.systemWorkspaceRoot,
      'system-workspace',
      'system-workspace-fallback'
    )
  }

  return activeRoot
}

/** 生成带来源的根目录描述。 */
export function createResolvedRoot(
  state: WorkspaceSessionState,
  path: Nullable<string>,
  source: WorkspaceRootResolutionSource,
  reason: WorkspaceRootResolutionReason
): WorkspaceResolvedRoot {
  return {
    path,
    kind: classifyRootKind(state, path),
    source,
    reason,
  }
}

/** 判断执行根是否属于站点目录。 */
export function isBrowserWorkspaceRoot(state: WorkspaceSessionState, path: string): boolean {
  return (
    !!state.browserSiteContext &&
    isSameOrChild(state.browserSiteContext.workspaceRoot, resolve(path))
  )
}

/** 相对覆盖路径以当前执行根为基准。 */
export function resolveRootOverridePath(state: WorkspaceSessionState, path: string): string {
  if (isAbsolute(path)) return resolve(path)

  const baseRoot = resolveExecutionWorkspaceRoot(state).path
  return baseRoot ? resolve(baseRoot, path) : resolve(path)
}

/** 创建不绑定成员目录的空上下文。 */
export function createDetachedState(): WorkspaceSessionState {
  return {
    sessionId: 'detached',
    generation: 0,
    agentSurfaceId: null,
    systemWorkspaceRoot: null,
    roots: [],
    activeRoot: null,
    executionRootOverride: null,
    sandboxRootOverride: null,
    browserSiteContext: null,
    switchAuthorizedRoots: [],
    mutationAuthorizedRoots: [],
  }
}

export const DesktopProjectRootMutationRequestSchema = withSession({
  path: RequiredStringSchema,
  scope: z.literal('project').optional(),
  activate: z.boolean().optional(),
})

const SystemPathActionRequestSchema = withSession({ path: RequiredStringSchema })

export const WorkspaceIpcRequestArgSchemas = {
  [IpcChannel.Project_AddRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.System_DeleteSession]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.Project_RemoveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.Project_SetActiveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.System_SetSystemWorkspaceActive]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_OpenPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_RevealPath]: single(SystemPathActionRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
