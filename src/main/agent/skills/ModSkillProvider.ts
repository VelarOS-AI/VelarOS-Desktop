import type {
  AgentModAxisRecord,
  AgentSkillDefinition,
  AgentSkillProvider,
} from '@velaros-ai/agent'
import type { AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import type { AgentRoleId } from '@velaros-ai/agent/protocol'
import { isEmpty, isFalse } from '@velaros-ai/core'

import type { DesktopAgentModLandingContext } from '../../kernel/AgentModRuntime'

/** 技能轴的一条贡献记录：声明（manifest 权威）+ 运行态绑定（正文载荷）+ 贡献者身份。 */
type ModSkillContributionRecord = AgentModAxisRecord<'skills'>

/**
 * 贡献级停用位在 mod 设置分片里的键（宿主保留命名空间，`$` 前缀）。
 *
 * **为什么贡献级停用是一等概念**：mod 级 `enabled` 回答「装没装 / 加不加载」，贡献级 disabled
 * 回答「这一条要不要用」——两者是包含关系不是竞争关系，一个多技能 mod 里「停用这条技能」与
 * 「停用整个 mod」本就是两件事。此前市场装来的技能在技能页连开关都不画，用户想临时关掉一条
 * 就得先学会「原来技能是 mod」，再去被文档自己称作高级视图的 mod 注册表里找那个 id——
 * 裁决说好的「不强加 mod 心智」恰恰在最日常的动作上失守了。
 *
 * 落在 mod 设置分片而不是另起一份存储：分片本就是「这个 mod 的用户态」，停用位是其中一格；
 * `$` 前缀把宿主保留键与 mod 作者声明的字段隔开（`ModUiSettings` 解析器拒绝 `$` 开头的 key）。
 */
function contributionEnabledKey(skillId: string): string {
  return `$contribution.skills.${skillId}.enabled`
}

/**
 * mod 技能默认优先级：低于内置 catalog（100）、略高于本地文件技能（60）。
 *
 * 索引截断时的展示序 = 用户手写 > mod 装来 > 泛化内置，与「重名本地文件优先」同一条价值观。
 */
const ModSkillDefaultPriority = 70

/** 技能列表页 / IPC 用的窄视图（不含正文，正文经 {@link ModSkillProvider.readMarkdown} 按需取）。 */
interface ModSkillCatalogEntry {
  id: string
  name: string
  description: string
  capabilityScopes: string[]
  /** 贡献该技能的 mod id：设置页「来自 mod「x」」来源标注取此值。 */
  modId: string
  enabled: boolean
  userVisible: boolean
}

function normalizeScopes(spaces: LooseOptional<readonly string[]>): string[] {
  return (spaces ?? []).map((space) => space.trim().toLowerCase()).filter(Boolean)
}

/**
 * 绑定来自 mod 的代码，形状不受类型系统保护——按 unknown 读，坏值当缺席。
 *
 * 这不是防御性堆砌：一个 mod 的坏绑定不许炸掉整条 skills 轴（那会连累其它 mod 的技能）。
 */
function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * mod 技能供应方：把激活 mod 的 `skills` 轴贡献折算成技能库条目。
 *
 * ## 三条装载纪律
 * 1. **声明是权威，绑定只出正文**：id / 名称 / 描述 / 档位 / 空间 / 优先级一律以 manifest 声明为准，
 *    运行态绑定只贡献 markdown 与工具门控等载荷字段。mod 的代码因此改不了自己在宿主里的身份。
 * 2. **来源由宿主盖章**：`sourceKind='plugin'` / `sourceId=<本 provider id>` 强制覆写——
 *    技能库按 `sourceId` 回查供应方（资源读取路由），让 mod 自报来源会把这条路由指向不存在的供应方。
 * 3. **role 档不对 mod 开放**：`skillKind='role'` 是全文常驻注入档（每回合进系统提示），
 *    只对宿主内置角色供应方开放；mod 声明 role 一律降级成 capability（指针 + 按需读取）并留诊断。
 *    信任级今天 fail-closed 到随包官方，这条是市场开闸后的前置防线（蓝图 §C5 提示词注入面）。
 *
 * 重名裁决在**技能库装配序**里执行：本 provider 排在 {@link FileSkillProvider} **之前**，
 * 技能库「后注册者覆盖先注册者」，因此同 id 时用户手写的本地文件技能赢；本 provider 只负责
 * 把被盖住的条目记成诊断（`desktop.mod.skill-shadowed-by-local-file`），绝不静默。
 */
class ModSkillProvider implements AgentSkillProvider {
  public readonly id = 'agent-mods'
  public readonly kind: AgentSkillProvider['kind'] = 'plugin'
  public readonly label = 'Mod 技能'

  private skills: readonly AgentSkillDefinition[] = []
  private readonly modIdBySkillId = new Map<string, string>()
  /** 装载期诊断（缺绑定 / role 降级）；重名诊断按当前文件技能集现算。 */
  private landingDiagnostics: readonly AgentModDiagnostic[] = []
  private generation = 0
  private readonly listeners = new Set<() => void>()
  /**
   * 最近一次投影交下来的宿主端口（设置分片读写）。
   *
   * 缓存的是**端口**不是值：读取仍然每次现取，因此技能页拨完开关不需要等下一次装载。
   * 没有投影发生过时为 null——那时也没有 mod 技能，开关无从谈起。
   */
  private landingContext: Nullable<DesktopAgentModLandingContext> = null
  /** 技能自己声明/绑定的 enabled（与用户拨的贡献级开关分开记，两者取与）。 */
  private readonly contributionEnabledBySkillId = new Map<string, boolean>()

  public constructor(
    private readonly deps: {
      /** 技能对哪些角色可见（与文件式技能同一份角色集，保证两来源平权）。 */
      roleIds: readonly AgentRoleId[]
      /** 本地文件技能 id 集合：重名裁决的另一半（用户手写的赢）。 */
      listLocalSkillIds: () => readonly string[]
    }
  ) {}

  /**
   * 落地一批 mod 技能贡献（激活 / 停用 / 增量装载后由 mod 投影整体重放）。
   *
   * 入参是**该次投影的全集**：停用一个 mod 后它的技能不在集合里，技能随即从库中消失（免重启）。
   * 返回本次落地诊断，交给 mod 运行时并入 overview，在 mod 注册表页可见。
   */
  public setContributions(
    records: readonly ModSkillContributionRecord[],
    context?: DesktopAgentModLandingContext
  ): readonly AgentModDiagnostic[] {
    if (context) this.landingContext = context
    const diagnostics: AgentModDiagnostic[] = []
    const skills: AgentSkillDefinition[] = []
    this.modIdBySkillId.clear()
    this.contributionEnabledBySkillId.clear()

    for (const record of records) {
      if (isEmpty(normalizeScopes(record.declaration.spaces))) {
        diagnostics.push({
          code: 'desktop.mod.skill-spaces-missing',
          message: `mod「${record.modId}」的技能「${record.key}」没有显式声明 spaces，该技能不进技能库。`,
          path: `contributes.skills.${record.key}.spaces`,
          modId: record.modId,
        })
        continue
      }
      if (!record.payload) {
        diagnostics.push({
          code: 'desktop.mod.skill-binding-missing',
          message: `mod「${record.modId}」声明了技能「${record.key}」但没给运行态绑定（技能正文），该技能不进技能库。`,
          path: `contributes.skills.${record.key}`,
          modId: record.modId,
        })
        continue
      }
      const skill = this.normalize(record, record.payload, diagnostics)
      if (!skill) {
        diagnostics.push({
          code: 'desktop.mod.skill-binding-invalid',
          message: `mod「${record.modId}」的技能「${record.key}」绑定里没有可用正文（markdown），该技能不进技能库。`,
          path: `contributes.skills.${record.key}`,
          modId: record.modId,
        })
        continue
      }
      skills.push(skill)
      this.modIdBySkillId.set(record.key, record.modId)
      this.contributionEnabledBySkillId.set(record.key, !isFalse(skill.enabled))
    }

    this.skills = skills.map((skill) => this.applyContributionSwitch(skill))
    this.landingDiagnostics = diagnostics
    this.generation += 1
    for (const listener of this.listeners) listener()
    return [...diagnostics, ...this.listShadowDiagnostics()]
  }

  public listSkills(): readonly AgentSkillDefinition[] {
    return this.skills
  }

  /**
   * 贡献级停用 / 启用（技能页那一个开关）。
   *
   * 与 mod 级 `enabled` 是**包含关系**：mod 停用 → 这条技能连同整个 mod 的贡献一起消失；
   * mod 开着而本开关关掉 → 只有这一条不进技能库，同 mod 的其它技能照常供货。
   * 停用位落 mod 设置分片的宿主保留键，因此重启后仍然成立；mod 被卸载后那一格按
   * orphaned-but-preserved 留着（装回来时用户上次的选择还在）。
   *
   * 返回是否命中一条 mod 技能——没命中说明该 id 不是 mod 贡献（调用方去查本地文件技能）。
   */
  public setEnabled(skillId: string, enabled: boolean): boolean {
    const id = skillId.trim()
    const modId = this.modIdBySkillId.get(id)
    if (!modId) return false
    this.landingContext?.modSettings.patch(modId, { [contributionEnabledKey(id)]: enabled })
    // `contributionEnabledBySkillId` 记的是声明/绑定自己的 enabled，用户开关不改它：
    // 声明就停用的技能，把开关打开也不该被强行点亮——本开关只能「再关一道」。
    this.skills = this.skills.map((skill) =>
      skill.id === id ? this.applyContributionSwitch(skill) : skill
    )
    this.generation += 1
    for (const listener of this.listeners) listener()
    return true
  }

  /** 贡献级开关是否开着（缺省开：没拨过的技能一律可用）。 */
  private isContributionEnabled(modId: string, skillId: string): boolean {
    const value = this.landingContext?.modSettings.read(modId)[contributionEnabledKey(skillId)]
    return value !== false
  }

  /** 把「声明/绑定给的 enabled」与「用户拨的贡献级开关」合成技能的最终可用位。 */
  private applyContributionSwitch(skill: AgentSkillDefinition): AgentSkillDefinition {
    const modId = this.modIdBySkillId.get(skill.id) ?? ''
    const enabled =
      (this.contributionEnabledBySkillId.get(skill.id) ?? true) &&
      this.isContributionEnabled(modId, skill.id)
    return enabled === skill.enabled ? skill : { ...skill, enabled }
  }

  /** 技能库据此判断是否需要重载：随每次投影落地单调递增。 */
  public getVersion(): string {
    return `mod-skills:${this.generation}`
  }

  /**
   * 目录式技能的捆绑资源 v1 不对 mod 开放。
   *
   * 归一化阶段已剥掉 `resourcePaths`，模型不会看到读不出来的资源指针；这里再兜一层空实现，
   * 保证技能库按 `sourceId` 路由过来时不会读到 mod 目录之外的东西。
   */
  public readSkillResource(): Nullable<string> {
    return null
  }

  /** 技能设置页 / composer 列表的窄视图（正文另取）。 */
  public listCatalog(): readonly ModSkillCatalogEntry[] {
    return this.skills.map((skill) => ({
      id: skill.id,
      name: skill.label,
      description: skill.description ?? '',
      capabilityScopes: [...skill.capabilityScopes],
      modId: this.modIdBySkillId.get(skill.id) ?? '',
      enabled: !isFalse(skill.enabled),
      userVisible: !isFalse(skill.userVisible),
    }))
  }

  /** 按 id 取技能正文（设置页预览 / 导出）；不是 mod 技能返回 null。 */
  public readMarkdown(id: string): Nullable<string> {
    const normalizedId = id.trim()
    return this.skills.find((skill) => skill.id === normalizedId)?.markdown ?? null
  }

  /** 落地诊断 + 当前重名诊断（本地文件技能集随时会变，重名一项现算）。 */
  public listDiagnostics(): readonly AgentModDiagnostic[] {
    return [...this.landingDiagnostics, ...this.listShadowDiagnostics()]
  }

  /** 技能集合变化订阅（IPC 据此广播 Skill_Changed，设置页免刷新）。 */
  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private listShadowDiagnostics(): readonly AgentModDiagnostic[] {
    const localSkillIds = new Set(this.deps.listLocalSkillIds())
    return this.skills
      .filter((skill) => localSkillIds.has(skill.id))
      .map((skill) => ({
        code: 'desktop.mod.skill-shadowed-by-local-file',
        message: `mod「${this.modIdBySkillId.get(skill.id) ?? '?'}」的技能「${skill.id}」与本地文件技能同名，本次生效的是本地文件版本（用户手写优先）。`,
        path: `contributes.skills.${skill.id}`,
        modId: this.modIdBySkillId.get(skill.id) ?? '',
      }))
  }

  /** 归一化一条贡献；绑定没给正文即判无效（返回 null，由调用方记诊断）。 */
  private normalize(
    record: ModSkillContributionRecord,
    payload: AgentSkillDefinition,
    diagnostics: AgentModDiagnostic[]
  ): Nullable<AgentSkillDefinition> {
    const markdown = readText(payload.markdown)
    if (!markdown) return null
    const declaration = record.declaration
    const declaredKind = declaration.skillKind ?? payload.skillKind
    if (declaredKind === 'role') {
      diagnostics.push({
        code: 'desktop.mod.skill-kind-downgraded',
        message: `mod「${record.modId}」的技能「${record.key}」声明为 role 档（全文常驻注入），Desktop 只对内置角色供应方开放该档，已降级为 capability（指针 + 按需读取）。`,
        path: `contributes.skills.${record.key}.skillKind`,
        modId: record.modId,
      })
    }
    const label = readText(declaration.name) || readText(payload.label) || record.key
    const description = readText(declaration.description) || readText(payload.description)
    const scopes = normalizeScopes(declaration.spaces)
    const payloadRoleIds = payload.roleIds ?? []
    // 目录式资源与来源项目根都是文件式技能的概念，mod 技能不继承（免下发读不出来的资源指针）。
    const {
      baseDir: _baseDir,
      resourcePaths: _resourcePaths,
      sourceResourceId: _sourceResourceId,
      ...portable
    } = payload
    const skill: AgentSkillDefinition = {
      ...portable,
      id: record.key,
      label,
      sourceKind: this.kind,
      sourceId: this.id,
      roleIds: isEmpty(payloadRoleIds) ? [...this.deps.roleIds] : [...payloadRoleIds],
      priority: declaration.priority ?? payload.priority ?? ModSkillDefaultPriority,
      markdown,
      skillKind: 'capability',
      capabilityScopes: scopes,
      enabled: !isFalse(payload.enabled),
      userVisible: !isFalse(payload.userVisible),
    }
    // 规范化后的描述为空时不覆盖：保留 payload 展开进来的原值。
    if (description) skill.description = description
    return skill
  }
}

export { ModSkillProvider }
export type { ModSkillCatalogEntry, ModSkillContributionRecord }
