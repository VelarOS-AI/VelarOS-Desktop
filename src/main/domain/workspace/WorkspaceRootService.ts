import { existsSync } from 'fs'
import { rm } from 'fs/promises'
import { AsyncLocalStorage } from 'async_hooks'
import { isAbsolute, relative, resolve, sep } from 'path'
import { AppError } from '@shared/error'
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
}

class WorkspaceRootService {
  private readonly sessionStates = new Map<string, WorkspaceSessionState>()
  private readonly contextStorage = new AsyncLocalStorage<WorkspaceSessionState>()

  runWithSessionContext<T>(sessionId: string, callback: () => T): T {
    const state = this.ensureSessionState(sessionId)
    return this.contextStorage.run(state, callback)
  }

  forkSessionContext(sourceSessionId: string, targetSessionId: string): void {
    const sourceState = this.ensureSessionState(sourceSessionId)
    const targetState = this.ensureSessionState(targetSessionId)

    targetState.roots = [...sourceState.roots]
    targetState.activeRoot = sourceState.activeRoot
    targetState.executionRootOverride = null
    targetState.browserSiteContext = null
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
    return this.listRoots(sessionId)
  }

  async deleteSession(sessionId: string): Promise<void> {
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

    const nextState: WorkspaceSessionState = {
      sessionId,
      sessionRoot: storagePathService.getSessionWorkspaceDir(sessionId),
      roots: [],
      activeRoot: null,
      executionRootOverride: null,
      browserSiteContext: null,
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

    const relativePath = relative(state.sessionRoot, resolvedPath)
    if (
      relativePath === ''
      || relativePath === '.'
      || relativePath.startsWith(`..${sep}`)
      || relativePath === '..'
    ) {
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
