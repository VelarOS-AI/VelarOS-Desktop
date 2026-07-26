import { AppError } from '@velaros-ai/core/error'

import { WorkspaceSpaceKind as Scope,type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceBinding = 'root' | 'site' | 'none'
export type SpaceToolScope = 'system' | 'project' | 'browser'
export type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site-origin'

export interface SpaceDescriptor {
  id: WorkspaceSpaceKind
  text: {
    labelKey: string
    hintKey: string
    startTitleKey: string
  }
  iconName: 'desktop' | 'folder-open' | 'browser'
  binding: SpaceBinding
  toolScope: SpaceToolScope
  memoryScope: SpaceMemoryScopeKind
  turnContextSourceIds: readonly string[]
}

const descriptors: readonly SpaceDescriptor[] = [
  {
    id: Scope.System,
    text: {
      labelKey: 'workspace.systemRoot',
      hintKey: 'workspace.systemRootHint',
      startTitleKey: 'workspace.systemStartTitle',
    },
    iconName: 'desktop',
    binding: 'none',
    toolScope: 'system',
    memoryScope: 'system',
    turnContextSourceIds: ['task.lifecycle', 'memory.recall'],
  },
  {
    id: Scope.Project,
    text: {
      labelKey: 'workspace.projectRoot',
      hintKey: 'workspace.projectRootHint',
      startTitleKey: 'workspace.projectStartTitle',
    },
    iconName: 'folder-open',
    binding: 'root',
    toolScope: 'project',
    memoryScope: 'project-root',
    turnContextSourceIds: [
      'workspace.editor-focus',
      'workspace.editor-selection',
      'workspace.filesystem-touches',
      'workspace.project-roots',
      'task.lifecycle',
      'memory.recall',
    ],
  },
  {
    id: Scope.Browser,
    text: {
      labelKey: 'workspace.browserSite',
      hintKey: 'workspace.browserSiteHint',
      startTitleKey: 'workspace.browserStartTitle',
    },
    iconName: 'browser',
    binding: 'site',
    toolScope: 'browser',
    memoryScope: 'site-origin',
    turnContextSourceIds: [
      'browser.manual-activity',
      'browser.current-page',
      'task.lifecycle',
      'memory.recall',
    ],
  },
]

class DesktopCapabilityScopeRegistry {
  private readonly byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))

  public list(): readonly SpaceDescriptor[] {
    return descriptors
  }

  public get(id: WorkspaceSpaceKind): SpaceDescriptor {
    const descriptor = this.byId.get(id)
    if (!descriptor)
      throw new AppError('NOT_FOUND', `未注册 Desktop 能力作用域：${id}`, undefined, {
        scopeId: id,
      })
    return descriptor
  }

  public resolve(id: LooseOptional<string>): Nullable<SpaceDescriptor> {
    const normalized = id?.trim()
    return normalized ? (this.byId.get(normalized as WorkspaceSpaceKind) ?? null) : null
  }
}

export const spaceRegistry = new DesktopCapabilityScopeRegistry()

export function getSpaceDescriptor(id: WorkspaceSpaceKind): SpaceDescriptor {
  return spaceRegistry.get(id)
}

export function buildWorkspaceSpaceRecord<T>(
  project: (descriptor: SpaceDescriptor) => T
): Record<WorkspaceSpaceKind, T> {
  return Object.fromEntries(
    descriptors.map((descriptor) => [descriptor.id, project(descriptor)])
  ) as Record<WorkspaceSpaceKind, T>
}
