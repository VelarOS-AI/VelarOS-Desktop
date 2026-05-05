import { basename, resolve } from 'path'
import type { WorkspaceRootEntry, WorkspaceTaskTarget } from '@shared/types'

interface WorkspaceTargetResolverInput {
  taskSummary: string
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
}

interface ProjectPlanTarget {
  id: string
  label: string
  target: WorkspaceTaskTarget
}

const BlockedProjectNameTokens = new Set(['app', 'code', 'desktop', 'project', 'repo', 'src'])

class WorkspaceTargetResolver {
  resolveProjectTargets(input: WorkspaceTargetResolverInput): ProjectPlanTarget[] {
    const text = input.taskSummary.toLowerCase()
    const roots = this.listSelectableRoots(input.workspaceRoots)

    if (this.mentionsAllWorkspaces(text) && roots.length) {
      return this.createTargets(roots.map((root) => root.path))
    }

    const matchedRootPaths = roots
      .filter((root) => this.isWorkspaceRootMentioned(text, root.path))
      .map((root) => root.path)
    const activeRoot = input.activeWorkspaceRoot?.trim() || null

    if (activeRoot && this.mentionsCurrentWorkspace(text)) {
      matchedRootPaths.unshift(activeRoot)
    }

    const targets = this.createTargets(matchedRootPaths)
    if (targets.length) {
      return targets
    }

    return [
      {
        id: 'workspace',
        label: '当前项目',
        target: this.createProjectTarget(activeRoot),
      },
    ]
  }

  createProjectTarget(rootPath: string | null | undefined): WorkspaceTaskTarget {
    return {
      kind: 'project',
      rootPath: rootPath?.trim() || null,
    }
  }

  private listSelectableRoots(
    workspaceRoots: WorkspaceRootEntry[] | undefined
  ): WorkspaceRootEntry[] {
    return (workspaceRoots ?? []).filter((root) => root.source === 'user' && root.exists)
  }

  private mentionsAllWorkspaces(text: string): boolean {
    return (
      /所有(项目|工作区|仓库)/.test(text) ||
      /全部(项目|工作区|仓库)/.test(text) ||
      /\ball\s+(projects|workspaces|repos|repositories)\b/i.test(text)
    )
  }

  private mentionsCurrentWorkspace(text: string): boolean {
    return (
      /当前(项目|工作区|仓库|repo)/.test(text) ||
      /这个(项目|工作区|仓库|repo)/.test(text) ||
      /\b(current|active|this)\s+(project|workspace|repo|repository)\b/i.test(text)
    )
  }

  private isWorkspaceRootMentioned(normalizedTaskSummary: string, rootPath: string): boolean {
    const normalizedRootPath = rootPath.toLowerCase()
    const rootName = basename(rootPath).toLowerCase()

    if (!rootName) {
      return false
    }

    if (normalizedTaskSummary.includes(normalizedRootPath)) {
      return true
    }

    if (this.containsToken(normalizedTaskSummary, rootName)) {
      return true
    }

    return this.extractProjectNameTokens(rootName).some((token) =>
      this.containsToken(normalizedTaskSummary, token)
    )
  }

  private containsToken(text: string, token: string): boolean {
    if (!token || token.length < 3) {
      return false
    }

    const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escapedToken}([^a-z0-9]|$)`, 'i').test(text)
  }

  private extractProjectNameTokens(rootName: string): string[] {
    const delimiterTokens = rootName.split(/[\s._-]+/)
    const camelTokens = rootName.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/\s+/)
    return [...delimiterTokens, ...camelTokens]
      .map((token) => token.trim().toLowerCase())
      .filter((token, index, allTokens) => {
        return (
          token.length >= 3 &&
          !BlockedProjectNameTokens.has(token) &&
          allTokens.indexOf(token) === index
        )
      })
  }

  private createTargets(rootPaths: string[]): ProjectPlanTarget[] {
    const uniqueRootPaths = rootPaths
      .map((rootPath) => resolve(rootPath))
      .filter((rootPath, index, allPaths) => allPaths.indexOf(rootPath) === index)
    const usedIds = new Set<string>()

    return uniqueRootPaths.map((rootPath, index) => {
      const label = basename(rootPath) || `项目 ${index + 1}`
      const baseId = this.createStableTargetId(label, index)
      const id = this.createUniqueTargetId(baseId, usedIds)
      return {
        id,
        label,
        target: this.createProjectTarget(rootPath),
      }
    })
  }

  private createStableTargetId(label: string, index: number): string {
    const slug = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

    return slug || `project-${index + 1}`
  }

  private createUniqueTargetId(baseId: string, usedIds: Set<string>): string {
    let candidate = baseId
    let suffix = 2
    while (usedIds.has(candidate)) {
      candidate = `${baseId}-${suffix}`
      suffix += 1
    }
    usedIds.add(candidate)
    return candidate
  }
}

export { WorkspaceTargetResolver }
export type { ProjectPlanTarget, WorkspaceTargetResolverInput }
