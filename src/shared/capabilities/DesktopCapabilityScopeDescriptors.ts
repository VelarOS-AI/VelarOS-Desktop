// 走 core/contracts（浏览器安全档）而不是 composition/mod：本文件 renderer 也读，
// 从装配侧取常量会把 Node 侧浏览器运行时依赖拖进渲染层 bundle。
import { BrowserModId } from '@mods/browser/identity'
import { AppError } from '@velaros-ai/core/error'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceBinding = 'root' | 'site' | 'none'
export type SpaceToolScope = 'system' | 'project' | 'browser'
export type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site-origin'

/**
 * 空间的**运行期**启用门：此刻它的工具到底开着没有。门关着时新建入口不出现、send 被拒，已存在的
 * 会话照旧可见可读——不然 headless 网关照着「值合法」放行，驱动方拿到 ok:true，对着一个跑不起来
 * 的会话。
 *
 * 门的种类只是**声明**：真去问的是 `DesktopSpaceRuntimeGates` 的探针，装配层才接官方 Mod
 * 接入名单。shared 层不认识那些服务，也就不会被它们的加载顺序绑架。
 */
export type SpaceRuntimeGate =
  /** 空间背后的官方 Mod 还没接回当前 Platform → 这个空间的会话跑不起来，用户也无从开启。 */
  { kind: 'desktop-mod'; modId: string }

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
  /**
   * 该空间此刻能不能干活由谁说了算；`null` = 无门，随包即用。
   *
   * 刻意**不是可选字段**：新增空间必须显式回答这一栏，忘记写是编译错误。
   */
  runtimeGate: Nullable<SpaceRuntimeGate>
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
    agentWorkspaceContract:
      '当前是系统工作区：处理本机文件、进程、桌面、Office 与计划任务。以当前系统状态为准，并用可验证结果收口。',
    // 会话由当前 Platform 执行，文件与命令能力随会话就绪，不设门。
    runtimeGate: null,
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
    agentWorkspaceContract:
      '当前是项目工作区：在已绑定项目根内阅读、修改、运行和验证。先理解相关代码与约束，再完成最小充分改动。',
    runtimeGate: null,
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
    agentWorkspaceContract:
      '当前是浏览器工作区：基于当前页面完成观察和操作。动作前读取实时页面状态，页面变化后重新确认关键结果。',
    // 浏览器运行时接回当前 Platform 之前，新建入口不出现、send 被判 SPACE_UNAVAILABLE，而**已存在的
    // 浏览器会话照旧可见可读**（见 listEnterableSpaces 的「入口 ≠ 数据面」）。没有这道门，空间照常
    // 建得出来却一个浏览器工具都没有——那才是真的 brick。
    runtimeGate: { kind: 'desktop-mod', modId: BrowserModId },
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
    return normalized ? (this.byId.get(normalized as WorkspaceSpaceKind) ?? null) : null
  }
}

export const spaceRegistry = new DesktopCapabilityScopeRegistry()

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
export function getDefaultSpaceForBinding(binding: SpaceBinding): WorkspaceSpaceKind {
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
