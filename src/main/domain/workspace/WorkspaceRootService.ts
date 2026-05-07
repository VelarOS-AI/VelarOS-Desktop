import { existsSync } from 'fs'
import { rm } from 'fs/promises'
import { AsyncLocalStorage } from 'async_hooks'
import { isAbsolute, resolve, sep } from 'path'
import { AppError } from '@shared/error'
import { getRelativePathInsideRoot, isPathInsideRoot } from '@shared/utils/PathContainmentHelper'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
} from '@shared/constants/workspaceVisibility'
import type { BrowserSiteContext, WorkspaceRootEntry } from '@shared/types'
import { storagePathService } from '../../storage/core/PathService'

interface WorkspaceSessionState {
  sessionId: string
  sessionRoot: string | null
  roots: string[]
  activeRoot: string | null
  executionRootOverride: string | null
  browserSiteContext: BrowserSiteContext | null
  switchAuthorizedRoots: string[]
  mutationAuthorizedRoots: string[]
}

interface ForkWorkspaceSessionContextOptions {
  activeRootOverride?: string | null
  inheritBrowserContext?: boolean
}

class WorkspaceRootService {
  private readonly sessionStates = new Map<string, WorkspaceSessionState>()
  private readonly childSessionIds = new Map<string, Set<string>>()
  private readonly parentSessionIds = new Map<string, string>()
  private readonly contextStorage = new AsyncLocalStorage<WorkspaceSessionState>()

  runWithSessionContext<T>(sessionId: string, callback: () => T): T {
    const state = this.ensureSessionState(sessionId)
    return this.contextStorage.run(state, callback)
  }

  forkSessionContext(
    sourceSessionId: string,
    targetSessionId: string,
    options: ForkWorkspaceSessionContextOptions = {}
  ): void {
    const sourceState = this.ensureSessionState(sourceSessionId)
    const targetState = this.ensureSessionState(targetSessionId)

    if (sourceSessionId !== targetSessionId) {
      this.detachFromParent(targetSessionId)
      const childIds = this.childSessionIds.get(sourceSessionId) ?? new Set<string>()
      childIds.add(targetSessionId)
      this.childSessionIds.set(sourceSessionId, childIds)
      this.parentSessionIds.set(targetSessionId, sourceSessionId)
    }

    targetState.roots = [...sourceState.roots]
    targetState.activeRoot = sourceState.activeRoot
    targetState.executionRootOverride = null
    targetState.browserSiteContext = options.inheritBrowserContext
      ? sourceState.browserSiteContext
      : null
    targetState.switchAuthorizedRoots = [...sourceState.switchAuthorizedRoots]
    targetState.mutationAuthorizedRoots = [...sourceState.mutationAuthorizedRoots]

    if (options.activeRootOverride?.trim()) {
      const activeRootOverride = resolve(options.activeRootOverride)
      targetState.roots = this.mergeRoots(targetState.roots, activeRootOverride)
      targetState.activeRoot = activeRootOverride
      this.authorizeWorkspaceRoot(targetState, activeRootOverride)
    }
  }

  runWithRootOverride<T>(sessionId: string, path: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveRootOverridePath(state, path)
    const overrideState: WorkspaceSessionState = {
      ...state,
      roots: this.mergeRoots(state.roots, resolvedPath),
      activeRoot: resolvedPath,
      executionRootOverride: resolvedPath,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  runWithBrowserWorkspace<T>(sessionId: string, url: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const browserSiteContext = this.createBrowserSiteContext(sessionId, url)
    const overrideState: WorkspaceSessionState = {
      ...state,
      executionRootOverride: browserSiteContext.workspaceRoot,
      browserSiteContext,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  enterBrowserSiteContext(sessionId: string, url: string): BrowserSiteContext {
    const state = this.ensureSessionState(sessionId)
    const browserSiteContext = this.createBrowserSiteContext(sessionId, url)
    state.browserSiteContext = browserSiteContext
    return browserSiteContext
  }

  clearBrowserSiteContext(sessionId: string): void {
    const state = this.ensureSessionState(sessionId)
    state.browserSiteContext = null
  }

  getBrowserSiteContext(sessionId?: string): BrowserSiteContext | null {
    return this.getCurrentState(sessionId).browserSiteContext
  }

  isBrowserModeActive(sessionId?: string): boolean {
    return !!this.getBrowserSiteContext(sessionId)
  }

  getActiveRootPath(sessionId?: string): string | null {
    const state = this.getCurrentState(sessionId)
    return state.activeRoot ?? state.sessionRoot
  }

  getExecutionRootPath(sessionId?: string): string {
    const state = this.getCurrentState(sessionId)
    const activeRoot = state.executionRootOverride ?? state.activeRoot ?? state.sessionRoot
    if (!activeRoot) {
      throw new AppError('VALIDATION', '当前没有激活的工作区。请先添加并选择工作区。')
    }

    return activeRoot
  }

  getSessionRootPath(sessionId?: string): string | null {
    return this.getCurrentState(sessionId).sessionRoot
  }

  resolveWorkspaceRootPath(sessionId: string, path?: string): string {
    const state = this.getCurrentState(sessionId)
    const trimmedPath = path?.trim()
    if (!trimmedPath) {
      return this.getExecutionRootPath(sessionId)
    }

    return this.resolveRootOverridePath(state, trimmedPath)
  }

  resolveWorkspaceAuthorizationRootPath(sessionId: string, path?: string): string {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveWorkspaceRootPath(sessionId, path)
    const candidates = [
      state.sessionRoot,
      state.activeRoot,
      ...state.roots,
      ...state.switchAuthorizedRoots,
      ...state.mutationAuthorizedRoots,
    ]
      .filter((candidate): candidate is string => !!candidate)
      .map((candidate) => resolve(candidate))
      .filter((candidate, index, allCandidates) => allCandidates.indexOf(candidate) === index)
      .filter((candidate) => this.isSameOrChild(candidate, resolvedPath))
      .sort((left, right) => right.length - left.length)

    return candidates[0] ?? resolvedPath
  }

  isPathInSessionWorkspace(sessionId: string, path: string): boolean {
    const sessionRoot = this.ensureSessionState(sessionId).sessionRoot
    return !!sessionRoot && this.isSameOrChild(sessionRoot, resolve(path))
  }

  hasWorkspaceSwitchAuthorization(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return (
      this.isPathInSessionWorkspace(sessionId, resolvedPath) ||
      state.switchAuthorizedRoots.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
    )
  }

  grantWorkspaceSwitchAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.switchAuthorizedRoots = this.mergeRoots(state.switchAuthorizedRoots, resolve(path))
  }

  hasWorkspaceMutationAuthorization(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return (
      this.isPathInSessionWorkspace(sessionId, resolvedPath) ||
      state.mutationAuthorizedRoots.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
    )
  }

  grantWorkspaceMutationAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.mutationAuthorizedRoots = this.mergeRoots(state.mutationAuthorizedRoots, resolve(path))
  }

  canAccessOutsideRoot(sessionId?: string): boolean {
    this.getCurrentState(sessionId)
    return false
  }

  listRoots(sessionId?: string): WorkspaceRootEntry[] {
    const state = this.getCurrentState(sessionId)
    const explicitRoots = state.roots.map((path) => resolve(path))
    const sessionRoot = state.sessionRoot ? resolve(state.sessionRoot) : null
    const activeRoot = state.activeRoot ?? sessionRoot
    const entries: WorkspaceRootEntry[] = []

    if (sessionRoot) {
      entries.push({
        path: sessionRoot,
        active: sessionRoot === activeRoot,
        exists: existsSync(sessionRoot),
        removable: false,
        source: 'session' as const,
      })
    }

    entries.push(
      ...explicitRoots.map((path) => ({
        path,
        active: path === activeRoot,
        exists: existsSync(path),
        removable: true,
        source: 'user' as const,
      }))
    )

    return entries
  }

  addRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = this.mergeRoots(state.roots, resolvedPath)
    state.activeRoot = resolvedPath
    this.authorizeWorkspaceRoot(state, resolvedPath)
    return this.listRoots(sessionId)
  }

  removeRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    state.roots = state.roots.filter((rootPath) => rootPath !== resolvedPath)

    if (state.activeRoot === resolvedPath) {
      state.activeRoot = state.roots[0] ?? state.sessionRoot
    }

    return this.listRoots(sessionId)
  }

  setActiveRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    if (state.sessionRoot && resolvedPath === state.sessionRoot) {
      state.activeRoot = state.sessionRoot
      return this.listRoots(sessionId)
    }

    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = this.mergeRoots(state.roots, resolvedPath)
    state.activeRoot = resolvedPath
    this.authorizeWorkspaceRoot(state, resolvedPath)
    return this.listRoots(sessionId)
  }

  async deleteSession(sessionId: string): Promise<void> {
    const childSessionIds = [...(this.childSessionIds.get(sessionId) ?? [])]
    this.childSessionIds.delete(sessionId)

    await Promise.all(childSessionIds.map((childSessionId) => this.deleteSession(childSessionId)))
    this.detachFromParent(sessionId)
    this.sessionStates.delete(sessionId)
    const sessionWorkspacePath = storagePathService.getSessionWorkspacePath(sessionId)

    await rm(sessionWorkspacePath, {
      recursive: true,
      force: true,
    })
  }

  private getCurrentState(sessionId?: string): WorkspaceSessionState {
    const contextState = this.contextStorage.getStore()
    if (contextState) {
      return contextState
    }

    if (sessionId) {
      return this.ensureSessionState(sessionId)
    }

    return this.createDetachedState()
  }

  private ensureSessionState(sessionId: string): WorkspaceSessionState {
    const existingState = this.sessionStates.get(sessionId)
    if (existingState) {
      return existingState
    }

    const runtimeTargetRoot =
      process.env.VELAROS_SELF_ITERATION_TARGET === '1' ||
      process.env.VELAROS_RUNTIME_TARGET === '1'
        ? resolve(process.cwd())
        : null
    const nextState: WorkspaceSessionState = {
      sessionId,
      sessionRoot: storagePathService.getSessionWorkspaceDir(sessionId),
      roots: runtimeTargetRoot ? [runtimeTargetRoot] : [],
      activeRoot: runtimeTargetRoot,
      executionRootOverride: null,
      browserSiteContext: null,
      switchAuthorizedRoots: runtimeTargetRoot ? [runtimeTargetRoot] : [],
      mutationAuthorizedRoots: runtimeTargetRoot ? [runtimeTargetRoot] : [],
    }
    this.sessionStates.set(sessionId, nextState)
    return nextState
  }

  private createDetachedState(): WorkspaceSessionState {
    return {
      sessionId: 'detached',
      sessionRoot: null,
      roots: [],
      activeRoot: null,
      executionRootOverride: null,
      browserSiteContext: null,
      switchAuthorizedRoots: [],
      mutationAuthorizedRoots: [],
    }
  }

  private detachFromParent(sessionId: string): void {
    const parentSessionId = this.parentSessionIds.get(sessionId)
    if (!parentSessionId) {
      return
    }

    this.parentSessionIds.delete(sessionId)
    const siblingIds = this.childSessionIds.get(parentSessionId)
    siblingIds?.delete(sessionId)
    if (siblingIds?.size === 0) {
      this.childSessionIds.delete(parentSessionId)
    }
  }

  private mergeRoots(roots: string[], nextRootPath: string): string[] {
    return [...roots.map((rootPath) => resolve(rootPath)), nextRootPath].filter(
      (rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index
    )
  }

  private assertRootPathIsSelectable(state: WorkspaceSessionState, resolvedPath: string): void {
    if (!state.sessionRoot) {
      return
    }

    const relativePath = getRelativePathInsideRoot(state.sessionRoot, resolvedPath)
    if (!relativePath || relativePath === '.') {
      return
    }

    const segments = relativePath.split(sep).filter(Boolean)
    if (
      segments.some(
        (segment) =>
          isInternalWorkspaceEntryName(segment) || isInternalWorkspaceDirectoryName(segment)
      )
    ) {
      throw new AppError('PERMISSION', '内部浏览器工作区只能在浏览器模式下单独访问。')
    }
  }

  private isSameOrChild(parentPath: string, childPath: string): boolean {
    return isPathInsideRoot(parentPath, childPath)
  }

  private authorizeWorkspaceRoot(state: WorkspaceSessionState, path: string): void {
    const resolvedPath = resolve(path)
    state.switchAuthorizedRoots = this.mergeRoots(state.switchAuthorizedRoots, resolvedPath)
    state.mutationAuthorizedRoots = this.mergeRoots(state.mutationAuthorizedRoots, resolvedPath)
  }

  private createBrowserSiteContext(sessionId: string, url: string): BrowserSiteContext {
    return {
      url,
      workspaceRoot: storagePathService.getSessionBrowserSiteWorkspaceDir(sessionId, url),
    }
  }

  private resolveRootOverridePath(state: WorkspaceSessionState, path: string): string {
    if (isAbsolute(path)) {
      return resolve(path)
    }

    const baseRoot = state.executionRootOverride ?? state.activeRoot ?? state.sessionRoot
    return baseRoot ? resolve(baseRoot, path) : resolve(path)
  }
}

export { WorkspaceRootService }
