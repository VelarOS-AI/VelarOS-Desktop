// 走 core/contracts（浏览器安全档）而不是 composition/mod：本文件 renderer 也读，
// 从装配侧取常量会把 CloakBrowser 启动器等 Node 侧依赖拖进渲染层 bundle。
import { AgentEnginesModId } from '@mods/agent-engines/identity'
import { ProjectModId } from '@mods/project/identity'
import { SystemModId } from '@mods/system/identity'
import { BrowserModId } from '@velaros-ai/browser/core/contracts'
import { AppError } from '@velaros-ai/core/error'

import type { SystemAdvancedRuntimeConfig } from '@velaros/ipc'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceBinding = 'root' | 'site' | 'none'
export type SpaceToolScope = 'system' | 'project' | 'browser' | 'engine'
export type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site-origin'

/**
 * 空间在产品入口（启动页选择器、侧栏「添加工作区」菜单）的暴露档。
 *
 * `gated` = 随包能力但**默认不出现**，由启用门决定何时可见。判决口径原为「默认不出现 /
 * 启用才可见 / 停用净退场」，其中第三句已按 2026-08-05 裁决拆成两句：
 *
 *  - **停用 = 新建入口消失 + 运行被拒**；
 *  - **已存在的会话保持可见可读可删**（卡片打 disabled 徽标并指向开关）。
 *
 * 合成一句会让一个可用性开关变成数据可见性开关：磁盘上的会话完好，界面上既看不到也删不掉，
 * 用户只能靠重新打开开关才知道数据还在。可见性因此刻意与枚举合法性分离——gated 空间仍是
 * 合法的持久化与 IPC 取值，门关上不会把已存在的会话变成非法数据。
 */
export type SpaceAvailability = 'default' | 'gated'

/**
 * `advancedRuntime` 里的布尔开关名。
 *
 * 从配置契约反推而不是抄一份字面量联合：开关改名/改类型会在这里编译红，
 * 而不是变成一道「永远查不到、于是永远放行」的哑门。
 */
type AdvancedRuntimeFlagId = {
  [K in keyof SystemAdvancedRuntimeConfig]-?: SystemAdvancedRuntimeConfig[K] extends boolean
    ? K
    : never
}[keyof SystemAdvancedRuntimeConfig]

/**
 * 空间的**运行期**启用门。
 *
 * 与 {@link SpaceAvailability} 是两件事，必须分开：`availability` 答的是「默认出不出现在
 * 产品入口」（静态档，随包不变），本字段答的是「此刻它的工具档 / 执行体到底开着没有」
 * （动态态，随 mod 启停与设置开关变）。合并成一个字段就会得出「合法 ⇒ 能干活」这个错误
 * 推论——headless 网关照着它放行，驱动方拿到 ok:true，对着一个零工具会话。
 *
 * 门的种类只是**声明**：真去问运行时的是 `DesktopSpaceRuntimeGates` 的探针，装配层才接
 * mod 装载器与 ConfigService。shared 层不认识那些服务，也就不会被它们的加载顺序绑架。
 */
export type SpaceRuntimeGate =
  /** Agent 领域 mod 未激活 → 该空间的工具类别整档缺席（DesktopAgentRuntimePolicy 判 `mod-disabled`）。 */
  | {
      kind: 'agent-mod'
      modId: string
      /** 普通用户有界面入口时给出；宿主私有基础件不得指向一条不可达路径。 */
      settingsPath?: string
      settingsCommand?: string
    }
  /** 高级运行时开关关着 → 会话建得出来，但执行体在 main 侧被拒（EngineExecutionCoordinator 抛 UNAVAILABLE）。 */
  | { kind: 'advanced-runtime-flag'; flag: AdvancedRuntimeFlagId }

export interface SpaceDescriptor {
  id: WorkspaceSpaceKind
  text: {
    labelKey: string
    hintKey: string
    startTitleKey: string
  }
  iconName: 'desktop' | 'folder-open' | 'browser' | 'agent'
  binding: SpaceBinding
  toolScope: SpaceToolScope
  memoryScope: SpaceMemoryScopeKind
  /** Agent 每轮只需知道的当前空间契约；null 表示该执行体不由 Desktop Agent 提示词驱动。 */
  agentWorkspaceContract: Nullable<string>
  turnContextSourceIds: readonly string[]
  availability: SpaceAvailability
  /**
   * 该空间此刻能不能干活由谁说了算；`null` = 无门，随包即用。
   *
   * 刻意**不是可选字段**：新增空间必须显式回答这一栏，忘记写是编译错误。上一轮
   * engine 空间就是靠「没人想起来还有一道运行开关」漏掉的。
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
    turnContextSourceIds: ['task.lifecycle', 'memory.recall'],
    availability: 'default',
    runtimeGate: {
      kind: 'agent-mod',
      modId: SystemModId,
      settingsPath: 'Mods → 系统',
      settingsCommand: 'node scripts/tools/velar-hooks.mjs navigate --page mods',
    },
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
    turnContextSourceIds: [
      'workspace.filesystem-touches',
      'workspace.project-roots',
      'task.lifecycle',
      'memory.recall',
    ],
    availability: 'default',
    runtimeGate: {
      kind: 'agent-mod',
      modId: ProjectModId,
      settingsPath: 'Mods → 项目',
      settingsCommand: 'node scripts/tools/velar-hooks.mjs navigate --page mods',
    },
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
    turnContextSourceIds: [
      'browser.manual-activity',
      'browser.current-page',
      'task.lifecycle',
      'memory.recall',
    ],
    // `default` + 有门 = 「恒列，除非门关着」：browser mod 出厂 `defaultEnabled: true`，
    // 所以正常情况下这一格与从前完全一样；用户在 Mods 页把它停掉时，新建入口消失、
    // send 被判 SPACE_UNAVAILABLE 并给出重新启用的命令，而**已存在的浏览器会话照旧可见可读**
    // （见 listEnterableSpaces 的「入口 ≠ 数据面」）。没有这道门，停用只会让空间照常建得出来
    // 却一个浏览器工具都没有——那才是真的 brick。
    availability: 'default',
    runtimeGate: {
      kind: 'agent-mod',
      modId: BrowserModId,
      settingsPath: 'Mods → 浏览器',
      settingsCommand: 'node scripts/tools/velar-hooks.mjs navigate --page mods',
    },
  },
  {
    id: Scope.Engine,
    text: {
      labelKey: 'workspace.engineRoot',
      hintKey: 'workspace.engineRootHint',
      startTitleKey: 'workspace.engineStartTitle',
    },
    iconName: 'agent',
    binding: 'root',
    // 专属工具档且**类别为空集**：外部引擎自带全套工具与上下文，Velar 侧零注入
    // （机械表达在 DesktopToolSpacePolicy 的 VelarToolFreeSpaceToolScopes）。
    toolScope: 'engine',
    memoryScope: 'project-root',
    agentWorkspaceContract: null,
    // 最小集 = 跨空间共有的两源。项目根/文件触碰两源刻意不给：引擎自己在同一个根上跑工具，
    // 它比 Velar 的 watcher 更早知道自己改了什么，再拼一份 chips 只会自相矛盾。
    turnContextSourceIds: ['task.lifecycle', 'memory.recall'],
    // 判决口径「默认不出现」：Agent Engines Mod 没激活时不进任何「用户可新建」入口。
    availability: 'gated',
    // 用户在 Mods 页启停的就是这一个 Mod；入口、IPC 与真实执行体必须读取同一激活态。旧版这里
    // 另读 `advancedRuntime.agentEnginesEnabled`，于是 Mods 页显示已开启，选择器却仍不出现。
    // Mod 关着时新建入口整档缺席，存量会话仍可见可读，只把执行禁用并指向 Mods 页。
    runtimeGate: {
      kind: 'agent-mod',
      modId: AgentEnginesModId,
      settingsPath: 'Mods → 开发引擎',
      settingsCommand: 'node scripts/tools/velar-hooks.mjs navigate --page mods',
    },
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

/**
 * 某种绑定形态的**默认**空间（= 该 binding 下唯一 `availability: 'default'` 的空间）。
 *
 * 用途是「只给了绑定参数、没给空间」时反推落点：给了项目根 → 绑根空间，给了站点 → 绑站点空间，
 * 都没给 → 无绑定空间。gated 空间刻意不参与反推：它们要显式点名才进得去，
 * 否则一条普通的 `--workspace-root` 就会莫名其妙落进一个受门控的空间。
 *
 * 不唯一即装配错误，当场炸：这条规则的正确性依赖"每种 binding 恰好一个默认空间"，静默挑第一个
 * 会让新增空间在某一天悄悄改变所有隐式路径的落点。
 */
export function getDefaultSpaceForBinding(binding: SpaceBinding): WorkspaceSpaceKind {
  const matched = spaceRegistry
    .listDefaultAvailable()
    .filter((descriptor) => descriptor.binding === binding)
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
