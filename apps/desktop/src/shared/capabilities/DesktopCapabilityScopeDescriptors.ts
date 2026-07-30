import { AppError } from '@velaros-ai/core/error'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceBinding = 'root' | 'site' | 'none'
export type SpaceToolScope = 'system' | 'project' | 'browser' | 'game'
export type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site-origin'

/**
 * 空间在产品入口（启动页选择器、侧栏「添加工作区」菜单）的暴露档。
 *
 * `gated` = 随包能力但**默认不出现**，由启用门决定何时可见（判决口径「默认不出现 /
 * 启用才可见 / 停用净退场」）。可见性刻意与枚举合法性分离：gated 空间仍是合法的
 * 持久化与 IPC 取值，门关上不会把已存在的会话变成非法数据。
 */
export type SpaceAvailability = 'default' | 'gated'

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
  availability: SpaceAvailability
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
    availability: 'default',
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
      'workspace.filesystem-touches',
      'workspace.project-roots',
      'task.lifecycle',
      'memory.recall',
    ],
    availability: 'default',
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
    availability: 'default',
  },
  {
    id: Scope.Game,
    text: {
      labelKey: 'workspace.gameRoot',
      hintKey: 'workspace.gameRootHint',
      startTitleKey: 'workspace.gameStartTitle',
    },
    // V1 不扩跨包图标闭集，先复用项目根图标语义。
    iconName: 'folder-open',
    binding: 'root',
    toolScope: 'game',
    memoryScope: 'project-root',
    turnContextSourceIds: [
      'game.runtime-errors',
      'game.selection',
      'game.scene-state',
      'task.lifecycle',
      'memory.recall',
    ],
    availability: 'gated',
  },
]

class DesktopCapabilityScopeRegistry {
  private readonly byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))

  /** 全集（含 gated）。查表、反查、按空间建 Record 一律用它——合法值不随门开合变。 */
  public list(): readonly SpaceDescriptor[] {
    return descriptors
  }

  /**
   * 默认暴露给用户的空间（产品入口列表用）。
   *
   * 「能被用户新建」与「是合法空间值」是两件事：入口列表读本方法，数据面读 {@link list}。
   * 两者混用会让启用门一关就把存量会话打成非法值。
   */
  public listDefaultAvailable(): readonly SpaceDescriptor[] {
    return descriptors.filter((descriptor) => descriptor.availability === 'default')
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
