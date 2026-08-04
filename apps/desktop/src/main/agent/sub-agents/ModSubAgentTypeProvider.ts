import type {
  AgentModAxisRecord,
  SubAgentTypeDescriptor,
  SubAgentTypeProvider,
} from '@velaros-ai/agent'
import type { AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import type { SubAgentTypeId, ToolCategoryId } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

/** 子 agent 类型轴的一条贡献记录：声明（manifest 权威）+ 运行态绑定（提示词正文）+ 贡献者身份。 */
type ModSubAgentTypeContributionRecord = AgentModAxisRecord<'subAgentTypes'>

/** 设置页 agents tab / 提示词段用的窄视图（不含路由面，那些由宿主盖章）。 */
interface ModSubAgentTypeCatalogEntry {
  id: string
  name: string
  /** 主 Agent 判断「何时该派它」的唯一依据（缺失即不落地）。 */
  description: string
  /** 贡献该类型的 mod id：设置页「来自 mod「x」」来源标注取此值。 */
  modId: string
  /** 宿主盖章的路由基座类型 id（设置页基座标注与提示词段共用）。 */
  base: SubAgentTypeId
  /** 子 agent 提示词正文（绑定给的那份；纯数据贡献为 null）。 */
  promptMarkdown: Nullable<string>
}

interface ModSubAgentTypeEntry {
  descriptor: SubAgentTypeDescriptor
  catalog: ModSubAgentTypeCatalogEntry
}

/**
 * 绑定来自 mod 的代码，形状不受类型系统保护——按 unknown 读，坏值当缺席。
 *
 * 一个 mod 的坏绑定不许炸掉整根子 agent 类型轴（那会连累其它 mod 的类型）。
 */
function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 绑定里**唯一**被宿主采信的字段：子 agent 提示词正文。 */
const BoundPromptField = 'promptAppend'

/**
 * mod 子 agent 类型供应方：把激活 mod 的 `subAgentTypes` 轴贡献折算成可派发的类型。
 *
 * ## 三条装载纪律（与 `ModSkillProvider` 同构）
 * 1. **声明是权威，绑定只出正文**：id / 名称 / 描述 / 工具类别 / 只读默认值一律以 manifest 声明为准，
 *    运行态绑定只贡献 `promptAppend`（子 agent 提示词）。mod 的代码因此改不了自己在宿主里的能力面。
 * 2. **路由面由宿主盖章**：`workerType` / `roleId` / `routeCategory` / `workerPhase` 决定注入哪套角色
 *    提示词、走哪条模型路由、记哪个执行阶段——那是宿主语义，声明 schema 里根本没有这些字段。
 *    mod 类型一律钉在**默认基座类型**（`general`）的路由面上，只能调工具类别 / 只读档 / 提示词。
 * 3. **内置永远赢**：与内置类型同名的 mod 贡献直接丢弃（`edit` / `verify` 这些名字背后是宿主的
 *    安全边界文案与写租约语义，不许被顶掉），与本地文件自定义 agent 同名的则让位给用户手写那份。
 *
 * ## 两条安全收窄（对齐首刀哲学：关掉越权面，保留受闸门保护的通路）
 * - **`toolNames` 面不对 mod 开放**：它经 `allowedTools` 直喂工具注册表，绕开类别裁决这道闸；
 *   内置类型全部 `toolNames: []`，对 mod 开放等于给它一条内置类型都没走过的通路。mod 想给子 agent
 *   工具，走「声明工具类别」这条既有闸门（mod 自己贡献的工具落 `general` 类别，照样拿得到）。
 * - **只读边界文案不可顶掉**：声明 `readonlyDefault` 的类型，宿主强制把只读边界文案追加进提示词，
 *   mod 的正文替代不了、删不掉——与内置 `explore` / `verify` / `review` 同一条铁律。
 *
 * 越权面之外的东西（工具类别、破坏性命令、写租约）一律走**既有闸门**：空间类别裁决、
 * 风险门控与审批网关、写租约串行化。本轴不新开权限，也不给 mod 旁路。
 */
class ModSubAgentTypeProvider implements SubAgentTypeProvider {
  public readonly id = 'agent-mods'

  private entries: readonly ModSubAgentTypeEntry[] = []
  /** 装载期诊断（内置重名 / 缺描述 / 越界字段被剥）；本地文件重名诊断现算。 */
  private landingDiagnostics: readonly AgentModDiagnostic[] = []
  private generation = 0
  private readonly listeners = new Set<() => void>()

  public constructor(
    private readonly deps: {
      /** 内置类型表：既是路由基座（`defaultTypeId` 那条），也是「内置不可被顶掉」的判据。 */
      builtinTypes: SubAgentTypeProvider
      /** 宿主已知的工具类别（越界类别一律剥除）。 */
      toolCategoryIds: readonly ToolCategoryId[]
      /** 只读档强制追加的边界文案（宿主铁律，mod 顶不掉）。 */
      readonlyBoundary: string
      /** 写租约作用域：有编辑能力的类型强制领租约，与内置 `edit` 同一条串行化不变量。 */
      projectMutateLeaseScope: string
      /** 本地文件自定义 agent id 集合：重名裁决的另一半（用户手写的赢）。 */
      listLocalCustomAgentIds: () => readonly string[]
    }
  ) {}

  /** 默认类型永远是内置那条：mod 改不了「没指定类型时派谁」。 */
  public get defaultTypeId(): SubAgentTypeId {
    return this.deps.builtinTypes.defaultTypeId
  }

  /**
   * 落地一批 mod 子 agent 类型贡献（激活 / 停用 / 增量装载后由 mod 投影整体重放）。
   *
   * 入参是**该次投影的全集**：停用一个 mod 后它的类型不在集合里，类型随即从可派发表中消失（免重启）。
   * 返回本次落地诊断，交给 mod 运行时并入 overview，在 mod 注册表页可见。
   */
  public setContributions(
    records: readonly ModSubAgentTypeContributionRecord[]
  ): readonly AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    const entries: ModSubAgentTypeEntry[] = []

    for (const record of records) {
      const entry = this.normalize(record, diagnostics)
      if (entry) entries.push(entry)
    }

    this.entries = entries
    this.landingDiagnostics = diagnostics
    this.generation += 1
    for (const listener of this.listeners) listener()
    return [...diagnostics, ...this.listShadowDiagnostics()]
  }

  public listDescriptors(): readonly SubAgentTypeDescriptor[] {
    return this.listLiveEntries().map((entry) => entry.descriptor)
  }

  public getDescriptor(id: SubAgentTypeId): Nullable<SubAgentTypeDescriptor> {
    const normalizedId = id.trim()
    return (
      this.listLiveEntries().find((entry) => entry.descriptor.id === normalizedId)?.descriptor ??
      null
    )
  }

  /** 设置页 agents tab / dispatch 提示词段的窄视图。 */
  public listCatalog(): readonly ModSubAgentTypeCatalogEntry[] {
    return this.listLiveEntries().map((entry) => entry.catalog)
  }

  /** 按 id 取提示词正文（设置页预览）；不是 mod 类型或纯数据贡献返回 null。 */
  public readPromptMarkdown(id: string): Nullable<string> {
    const normalizedId = id.trim()
    return (
      this.listLiveEntries().find((entry) => entry.descriptor.id === normalizedId)?.catalog
        .promptMarkdown ?? null
    )
  }

  /** 消费方据此判断是否需要重取：随每次投影落地单调递增。 */
  public getVersion(): string {
    return `mod-subagent-types:${this.generation}`
  }

  /** 落地诊断 + 当前重名诊断（本地文件 agent 集随时会变，重名一项现算）。 */
  public listDiagnostics(): readonly AgentModDiagnostic[] {
    return [...this.landingDiagnostics, ...this.listShadowDiagnostics()]
  }

  /** 类型集合变化订阅（IPC 据此广播 CustomAgent_Changed，设置页免刷新）。 */
  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * 被本地文件自定义 agent 同名盖住的条目当次不生效——派发因此落到用户手写那份上。
   *
   * 本方法在每次派发与每次系统提示词装配上都会走到，而重名判据要现读（文件随时会变）；
   * 零贡献时直接短路，免掉「没有 mod 也扫一遍 agents 目录」的空转。
   */
  private listLiveEntries(): readonly ModSubAgentTypeEntry[] {
    if (isEmpty(this.entries)) return this.entries
    const localIds = new Set(this.deps.listLocalCustomAgentIds())
    return this.entries.filter((entry) => !localIds.has(entry.descriptor.id))
  }

  private listShadowDiagnostics(): readonly AgentModDiagnostic[] {
    const localIds = new Set(this.deps.listLocalCustomAgentIds())
    return this.entries
      .filter((entry) => localIds.has(entry.descriptor.id))
      .map((entry) => ({
        code: 'desktop.mod.subagent-type-shadowed-by-local-file',
        message: `mod「${entry.catalog.modId}」的子 agent 类型「${entry.descriptor.id}」与本地文件自定义 agent 同名，本次生效的是本地文件版本（用户手写优先）。`,
        path: `contributes.subAgentTypes.${entry.descriptor.id}`,
        modId: entry.catalog.modId,
      }))
  }

  /** 路由基座：默认类型那条描述符，mod 类型的全部路由面从这里盖章。 */
  private baseDescriptor(): SubAgentTypeDescriptor {
    const base = this.deps.builtinTypes.getDescriptor(this.deps.builtinTypes.defaultTypeId)
    if (!base) {
      throw new AppError(
        'INTERNAL',
        `子 agent 类型基座缺席：内置类型表没有默认类型「${this.deps.builtinTypes.defaultTypeId}」。`
      )
    }
    return base
  }

  /** 归一化一条贡献；不落地的（内置重名 / 缺描述）返回 null 并已记诊断。 */
  private normalize(
    record: ModSubAgentTypeContributionRecord,
    diagnostics: AgentModDiagnostic[]
  ): Nullable<ModSubAgentTypeEntry> {
    const id = record.key
    const path = `contributes.subAgentTypes.${id}`
    if (this.deps.builtinTypes.getDescriptor(id)) {
      diagnostics.push({
        code: 'desktop.mod.subagent-type-shadowed-by-builtin',
        message: `mod「${record.modId}」的子 agent 类型「${id}」与内置类型同名，内置语义（安全边界与写租约）不接受覆盖，该类型不生效。`,
        path,
        modId: record.modId,
      })
      return null
    }

    const declaration = record.declaration
    const description = readText(declaration.description)
    if (!description) {
      diagnostics.push({
        code: 'desktop.mod.subagent-type-description-missing',
        message: `mod「${record.modId}」的子 agent 类型「${id}」没给 description；它是主 Agent 判断何时派发的唯一依据，缺失即不落地（防滥用闸门）。`,
        path,
        modId: record.modId,
      })
      return null
    }

    const base = this.baseDescriptor()
    const toolCategories = this.resolveToolCategories(record, base, diagnostics)
    if (!isEmpty(declaration.toolNames ?? [])) {
      diagnostics.push({
        code: 'desktop.mod.subagent-type-tool-names-dropped',
        message: `mod「${record.modId}」的子 agent 类型「${id}」声明了 toolNames（直接指名工具会绕开类别裁决），Desktop 不对 mod 开放该面，已剥除；请改用工具类别声明。`,
        path: `${path}.toolNames`,
        modId: record.modId,
      })
    }
    this.recordIgnoredBindingFields(record, diagnostics)

    const readonlyDefault = declaration.readonlyDefault ?? base.readonlyDefault
    const promptMarkdown = readText(record.payload?.promptAppend) || null
    const promptAppend =
      [promptMarkdown, readonlyDefault ? this.deps.readonlyBoundary : null]
        .filter(Boolean)
        .join('\n\n') || null

    return {
      descriptor: {
        id,
        workerType: base.workerType,
        roleId: base.roleId,
        routeCategory: base.routeCategory,
        workerPhase: base.workerPhase,
        toolCategories,
        toolNames: [],
        // 有编辑能力就得领写租约：与内置 edit 同一条串行化不变量，不由 mod 自选。
        resourceLeaseScope: toolCategories.includes('project-changes')
          ? this.deps.projectMutateLeaseScope
          : null,
        readonlyDefault,
        promptAppend,
      },
      catalog: {
        id,
        name: readText(declaration.label) || id,
        description,
        modId: record.modId,
        base: base.id,
        promptMarkdown,
      },
    }
  }

  /** 声明的类别过宿主已知集；一条都不剩（或压根没声明）时回落基座类别。 */
  private resolveToolCategories(
    record: ModSubAgentTypeContributionRecord,
    base: SubAgentTypeDescriptor,
    diagnostics: AgentModDiagnostic[]
  ): readonly ToolCategoryId[] {
    const declared = (record.declaration.toolCategoryIds ?? []).map((entry) => entry.trim())
    if (isEmpty(declared)) return base.toolCategories
    const known = new Set<string>(this.deps.toolCategoryIds)
    const accepted = declared.filter((entry) => known.has(entry)) as ToolCategoryId[]
    const rejected = declared.filter((entry) => !known.has(entry))
    if (!isEmpty(rejected)) {
      diagnostics.push({
        code: 'desktop.mod.subagent-type-tool-categories-dropped',
        message: `mod「${record.modId}」的子 agent 类型「${record.key}」声明了 Desktop 不认识的工具类别（${rejected.join(', ')}），已剥除。`,
        path: `contributes.subAgentTypes.${record.key}.toolCategoryIds`,
        modId: record.modId,
      })
    }
    return isEmpty(accepted) ? base.toolCategories : [...new Set(accepted)]
  }

  /** 绑定里除提示词正文之外的字段一律不采信；mod 真写了就留一条诊断，绝不静默。 */
  private recordIgnoredBindingFields(
    record: ModSubAgentTypeContributionRecord,
    diagnostics: AgentModDiagnostic[]
  ): void {
    const ignored = Object.keys(asRecord(record.payload) ?? {}).filter(
      (key) => key !== BoundPromptField
    )
    if (isEmpty(ignored)) return
    diagnostics.push({
      code: 'desktop.mod.subagent-type-binding-fields-ignored',
      message: `mod「${record.modId}」的子 agent 类型「${record.key}」在运行态绑定里给了 ${ignored.join(', ')}；绑定只出提示词正文（${BoundPromptField}），身份与路由面以 manifest 声明和宿主盖章为准，这些字段已忽略。`,
      path: `contributes.subAgentTypes.${record.key}`,
      modId: record.modId,
    })
  }
}

export { ModSubAgentTypeProvider }
export type { ModSubAgentTypeCatalogEntry, ModSubAgentTypeContributionRecord }
