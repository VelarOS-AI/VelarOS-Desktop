// 域：空间可组装地基（宪章 §2「空间可组装是核心验收」阶段①）。
//
// SpaceDescriptor 把「一个工作区空间的全部差异面」收敛成一份声明式描述符——新增空间 = 一份
// descriptor + 既有能力组装，零分派点代码改动（190 分派点改查表是阶段②，本文件只立模型+注册表+
// 三预制）。三份预制（system/project/browser）**行为逐字节**：所有值从现状常量原样引用或搬迁
// （常驻集引用 residentTools、turn-context 源集从 turnContextSources 搬入、文案 key/图标名对齐
// renderer descriptor 与 UI 图标组件），只换身份「硬编码枚举 → 预制声明」。
//
// 家在 @velaros/core 而非 agent-runtime:核心法条要求既有 190 分派点（含 core 层的
// turnContextSources / memoryScope / toolSpacePolicy）最终都查这张表,而 core 被 main-runtime 与
// renderer 共同依赖、是唯一对所有消费者可达的地板;放在 agent-runtime 会让 core 层分派点无法查表
// （core→agent-runtime 反向依赖）。
import {
  BrowserSpaceExcludedResidentToolNames,
  BrowserSpaceResidentToolNames,
  ProjectSpaceResidentToolNames,
} from '../constants/residentTools'
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import type { TurnContextSourceId } from '../types/turnContext'

/**
 * 成员绑定语义：一个空间的成员身份键取自什么。
 * - `root` —— 绑定的项目根路径（project）。
 * - `site` —— 受控浏览器当前站点（browser）。
 * - `none` —— 无绑定，成员按序号区分（system）。
 */
export type SpaceBinding = 'root' | 'site' | 'none'

/**
 * 该空间在 toolSpacePolicy 里拥有的分类 scope（空间级工具的归属轴）。
 * 与 `ToolSpaceCategoryScope` 的三个具体空间值对齐（shared/virtual 是跨空间概念，不归任何单一空间）。
 */
export type SpaceToolScope = 'system' | 'project' | 'browser'

/**
 * 记忆作用域派生类型（宪章 §7 记忆按空间自然实体归集）。
 * - `system`       —— system 空间共享池，靠相关性召回。
 * - `project-root` —— project 空间，按项目根聚（`project:<root>`）。
 * - `site-origin`  —— browser 空间，按站点 origin 聚（`site:<origin>`）。
 *
 * 当前与 `binding` 一一对应（none↔system / root↔project-root / site↔site-origin），但作为独立声明
 * 轴显式声明:记忆归集策略概念上独立于成员身份键（未来空间可绑定根却共享全局池）。
 */
export type SpaceMemoryScopeKind = 'system' | 'project-root' | 'site-origin'

/** i18n 文案 key（后端单源；renderer 的 MessageKey 视图在阶段②收敛引用这些字符串）。 */
export interface SpaceTextKeys {
  /** 分类名（切换器分段、下拉条目、会话来源标签共用）。 */
  labelKey: string
  /** 定位说明（悬浮提示等）。 */
  hintKey: string
  /** 空会话落地页标题。 */
  startTitleKey: string
}

/**
 * 空间描述符——一个工作区空间全部差异面的声明式单源。
 *
 * 字段按现三空间真实差异面盘点收口：身份 + 文案/图标（展示面）+ 绑定/记忆（成员身份与记忆归集）
 * + 工具面（scope/常驻集/剔除集）+ turn-context 源集。新增空间即新增一份此结构。
 */
export interface SpaceDescriptor {
  /** 空间身份键（现 WorkspaceSpaceKind 值；注册轴开放后 id 可为任意字符串）。 */
  id: WorkspaceSpaceKind
  /** i18n 文案 key 三件套。 */
  text: SpaceTextKeys
  /**
   * 图标语义名（UI 图标映射锚点）：desktop=DesktopIcon / folder-open=FolderOpenIcon /
   * browser=宿主品牌注入。本库不承载图标资产，仅声明语义名。
   */
  iconName: string
  /** 成员绑定语义（root|site|none）。 */
  binding: SpaceBinding
  /** 工具面 scope（该空间在 toolSpacePolicy 拥有的分类归属）。 */
  toolScope: SpaceToolScope
  /** 记忆作用域派生类型。 */
  memoryScope: SpaceMemoryScopeKind
  /**
   * 空间核心常驻工具集（引用 residentTools 权威数组，逐字节等价）。
   * system 空间无空间级常驻集（走全局 bootstrap），为空数组。
   */
  residentToolNames: readonly string[]
  /**
   * 需从默认常驻集剔除的工具（browser 空间剔除泄漏进来的项目 setup 工具）。
   * 其余空间为空数组。
   */
  excludedResidentToolNames: readonly string[]
  /** turn-context 白名单源集（宪章 §Ring1 八源协议的空间行）。 */
  turnContextSourceIds: readonly TurnContextSourceId[]
}

// ── 三份官方预制 descriptor（行为逐字节；值原样引用/搬迁自现状常量）──

const systemSpaceDescriptor: SpaceDescriptor = {
  id: WorkspaceSpaceKind.System,
  text: {
    labelKey: 'workspace.systemRoot',
    hintKey: 'workspace.systemRootHint',
    startTitleKey: 'workspace.systemStartTitle',
  },
  iconName: 'desktop',
  binding: 'none',
  toolScope: 'system',
  memoryScope: 'system',
  residentToolNames: [],
  excludedResidentToolNames: [],
  // 搬迁自 TurnContextSourcesBySpace[System]（一字不动）。
  turnContextSourceIds: ['task.lifecycle', 'memory.recall'],
}

const projectSpaceDescriptor: SpaceDescriptor = {
  id: WorkspaceSpaceKind.Project,
  text: {
    labelKey: 'workspace.projectRoot',
    hintKey: 'workspace.projectRootHint',
    startTitleKey: 'workspace.projectStartTitle',
  },
  iconName: 'folder-open',
  binding: 'root',
  toolScope: 'project',
  memoryScope: 'project-root',
  residentToolNames: ProjectSpaceResidentToolNames,
  excludedResidentToolNames: [],
  // 搬迁自 TurnContextSourcesBySpace[Project]（一字不动）。
  turnContextSourceIds: [
    'workspace.editor-focus',
    'workspace.editor-selection',
    'workspace.filesystem-touches',
    'workspace.project-roots',
    'task.lifecycle',
    'memory.recall',
  ],
}

const browserSpaceDescriptor: SpaceDescriptor = {
  id: WorkspaceSpaceKind.Browser,
  text: {
    labelKey: 'workspace.browserSite',
    hintKey: 'workspace.browserSiteHint',
    startTitleKey: 'workspace.browserStartTitle',
  },
  iconName: 'browser',
  binding: 'site',
  toolScope: 'browser',
  memoryScope: 'site-origin',
  residentToolNames: BrowserSpaceResidentToolNames,
  excludedResidentToolNames: BrowserSpaceExcludedResidentToolNames,
  // 搬迁自 TurnContextSourcesBySpace[Browser]（一字不动）。
  turnContextSourceIds: [
    'browser.manual-activity',
    'browser.current-page',
    'task.lifecycle',
    'memory.recall',
  ],
}

/** 空间预制的固定展示顺序（对齐 renderer WORKSPACE_SPACE_ORDER：system → project → browser）。 */
const SpaceDescriptorOrder: readonly SpaceDescriptor[] = [
  systemSpaceDescriptor,
  projectSpaceDescriptor,
  browserSpaceDescriptor,
]

/**
 * 空间注册表（get/list/resolve）——空间描述符的查表单源。
 *
 * 内部按 id 建 Map（对新空间开放），不用 `Record<WorkspaceSpaceKind, …>` 枚举字面量:注册轴开放后
 * 空间 id 可超出三枚举值。预制以数组声明、Map 派生，不新增枚举硬分派点。
 */
export class SpaceRegistry {
  private readonly ordered: readonly SpaceDescriptor[]
  private readonly byId: Map<string, SpaceDescriptor>

  constructor(descriptors: readonly SpaceDescriptor[]) {
    this.ordered = descriptors
    this.byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))
  }

  /** 全部描述符（固定顺序）。 */
  public list(): readonly SpaceDescriptor[] {
    return this.ordered
  }

  /** 按已知空间 kind 严格取描述符；未注册即抛（三预制恒在，防御分支）。 */
  public get(id: WorkspaceSpaceKind): SpaceDescriptor {
    const descriptor = this.byId.get(id)
    if (!descriptor) throw new Error(`no space descriptor registered for id: ${id}`)
    return descriptor
  }

  /** 宽容解析任意（含未知/缺席）空间 id：命中返回描述符，否则 null（边界数据/双轨回退用）。 */
  public resolve(id: LooseOptional<string>): Nullable<SpaceDescriptor> {
    const normalized = id?.trim()
    if (!normalized) return null
    return this.byId.get(normalized) ?? null
  }
}

/** 官方预制注册表实例（系统/项目/浏览器三份预制）。 */
export const spaceRegistry = new SpaceRegistry(SpaceDescriptorOrder)

/** 按已知空间 kind 取描述符的便捷函数（= spaceRegistry.get）。 */
export function getSpaceDescriptor(id: WorkspaceSpaceKind): SpaceDescriptor {
  return spaceRegistry.get(id)
}

/**
 * 把注册表折叠成按空间 kind 键的 Record（供既有 `Record<WorkspaceSpaceKind, T>` 消费面派生，
 * 取代散落的枚举字面量表）。累加器 `as` 是 builder 桥接（§12.5 白名单），完整性由三预制齐全保证。
 */
export function buildWorkspaceSpaceRecord<T>(
  project: (descriptor: SpaceDescriptor) => T,
): Record<WorkspaceSpaceKind, T> {
  const record = {} as Record<WorkspaceSpaceKind, T>
  for (const descriptor of spaceRegistry.list()) {
    record[descriptor.id] = project(descriptor)
  }
  return record
}
