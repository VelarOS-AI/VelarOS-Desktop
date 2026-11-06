import { toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { BuiltinSkillNames } from '@velaros-ai/velaros/skills/contracts'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceBinding = 'root' | 'site' | 'none'
export type SpaceToolScope = 'system' | 'project' | 'browser'
/** 长期记忆按什么分作用域：系统空间共用一份，项目按项目根，浏览器按站点（与站点工作区同一分格）。 */
type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site'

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
  /** Agent 每轮只需知道的当前空间契约。 */
  agentWorkspaceContract: string
  defaultSkills: readonly string[]
}

const descriptors: readonly SpaceDescriptor[] = [
  {
    id: Scope.System,
    defaultSkills: [],
    text: {
      labelKey: 'workspace.systemRoot',
      hintKey: 'workspace.systemRootHint',
      startTitleKey: 'workspace.systemStartTitle',
    },
    iconName: 'desktop',
    binding: 'none',
    toolScope: 'system',
    memoryScope: 'system',
    agentWorkspaceContract:
      '当前是系统工作区：处理本机文件、进程、桌面、Office 与计划任务。以当前系统状态为准，并用可验证结果收口。',
  },
  {
    id: Scope.Project,
    defaultSkills: [],
    text: {
      labelKey: 'workspace.projectRoot',
      hintKey: 'workspace.projectRootHint',
      startTitleKey: 'workspace.projectStartTitle',
    },
    iconName: 'folder-open',
    binding: 'root',
    toolScope: 'project',
    memoryScope: 'project-root',
    agentWorkspaceContract:
      '当前是项目工作区。普通文件读取用 node:fs/promises；相关改动一次提交。修改项目源码、配置和文档时优先使用 velaros:project 的 commit({changes})，不强制所有写入走事务。projectRoot 可指定其他根，各根独立校验和撤回。核对已提交内容用回执或 inspect；只在需要最新磁盘内容时重读。格式化、代码生成可直接使用 Node 或命令，不为补记录重复写入；直接写入不计入本轮改动卡。',
  },
  {
    id: Scope.Browser,
    defaultSkills: [BuiltinSkillNames.browser],
    text: {
      labelKey: 'workspace.browserSite',
      hintKey: 'workspace.browserSiteHint',
      startTitleKey: 'workspace.browserStartTitle',
    },
    iconName: 'browser',
    binding: 'site',
    toolScope: 'browser',
    memoryScope: 'site',
    agentWorkspaceContract:
      '当前是浏览器工作区：基于当前页面完成观察和操作。动作前读取实时页面状态，页面变化后重新确认关键结果。',
  },
]

class DesktopCapabilityScopeRegistry {
  private readonly byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))

  /** 全集。查表、反查、按空间建 Record 一律用它——合法值不随门开合变。 */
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
    return normalized ? toNullable(this.byId.get(normalized as WorkspaceSpaceKind)) : null
  }
}

export const spaceRegistry = new DesktopCapabilityScopeRegistry()

/** 全部空间，按产品入口的展示顺序：日常任务、项目开发、网页办公。 */
export const WorkspaceSpaces: readonly WorkspaceSpaceKind[] = descriptors.map(
  (descriptor) => descriptor.id
)

export function getSpaceDescriptor(id: WorkspaceSpaceKind): SpaceDescriptor {
  return spaceRegistry.get(id)
}

/**
 * 某种绑定形态的**默认**空间（= 该 binding 下唯一的空间）。
 *
 * 用途是「只给了绑定参数、没给空间」时反推落点：给了项目根 → 绑根空间，给了站点 → 绑站点空间，
 * 都没给 → 无绑定空间。
 *
 * 不唯一即装配错误，当场炸：这条规则的正确性依赖"每种 binding 恰好一个默认空间"，静默挑第一个
 * 会让新增空间在某一天悄悄改变所有隐式路径的落点。
 */
function getDefaultSpaceForBinding(binding: SpaceBinding): WorkspaceSpaceKind {
  const matched = spaceRegistry.list().filter((descriptor) => descriptor.binding === binding)
  if (matched.length !== 1)
    throw new AppError(
      'INVARIANT',
      `绑定形态 "${binding}" 必须恰好对应一个默认空间，实际 ${matched.length} 个`,
      undefined,
      { binding, matched: matched.map((descriptor) => descriptor.id) }
    )
  return matched[0]!.id
}

/**
 * 由绑定参数反推目标空间——**全仓唯一一份**。
 *
 * 这条规则此前有三份拷贝（hook 网关 / renderer 的 hook send 桥 / 定时任务服务），且已经分家：
 * 网关那份只认显式 `--space`、其余一律回落 system，于是最常用的
 * `send --session <新id> --workspace-root <dir>` 建出来的是 project 会话、回执却报 `space:'system'`，
 * 而文档正教人拿这个字段当结论。判定收进注册表这一处后，新增空间只改注册表。
 *
 * **两者都给时站点优先**：站点 URL 只有浏览器任务才有理由携带，而项目根还会被当作"工作目录"
 * 顺带传下来（hook 的 send 就会用已存在 folder 的项目根回填 `workspaceRoot`）——所以它是更弱的
 * 信号。三份拷贝当年在这一格上就不一致，这里把它定死并写明，而不是留给下一个读者再猜一次。
 */
export function inferWorkspaceSpaceFromBindings(input: {
  workspaceRoot?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
}): WorkspaceSpaceKind {
  if (input.browserSiteUrl?.trim()) return getDefaultSpaceForBinding('site')
  if (input.workspaceRoot?.trim()) return getDefaultSpaceForBinding('root')
  return getDefaultSpaceForBinding('none')
}

export function buildProjectSpaceRecord<T>(
  project: (descriptor: SpaceDescriptor) => T
): Record<WorkspaceSpaceKind, T> {
  return Object.fromEntries(
    descriptors.map((descriptor) => [descriptor.id, project(descriptor)])
  ) as Record<WorkspaceSpaceKind, T>
}
