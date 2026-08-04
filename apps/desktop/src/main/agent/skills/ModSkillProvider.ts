import type { AgentModAxisRecord, AgentSkillDefinition, AgentSkillProvider } from '@velaros-ai/agent'
import type { AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import type { AgentRoleId } from '@velaros-ai/agent/protocol'
import { isEmpty, isFalse } from '@velaros-ai/core'

/** 技能轴的一条贡献记录：声明（manifest 权威）+ 运行态绑定（正文载荷）+ 贡献者身份。 */
type ModSkillContributionRecord = AgentModAxisRecord<'skills'>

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
    records: readonly ModSkillContributionRecord[]
  ): readonly AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    const skills: AgentSkillDefinition[] = []
    this.modIdBySkillId.clear()

    for (const record of records) {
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
    }

    this.skills = skills
    this.landingDiagnostics = diagnostics
    this.generation += 1
    for (const listener of this.listeners) listener()
    return [...diagnostics, ...this.listShadowDiagnostics()]
  }

  public listSkills(): readonly AgentSkillDefinition[] {
    return this.skills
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
    const declaredScopes = normalizeScopes(declaration.spaces)
    const scopes = isEmpty(declaredScopes)
      ? normalizeScopes(payload.capabilityScopes)
      : declaredScopes
    const payloadRoleIds = payload.roleIds ?? []
    // 目录式资源与来源项目根都是文件式技能的概念，mod 技能不继承（免下发读不出来的资源指针）。
    const {
      baseDir: _baseDir,
      resourcePaths: _resourcePaths,
      sourceResourceId: _sourceResourceId,
      ...portable
    } = payload
    return {
      ...portable,
      id: record.key,
      label,
      ...(description ? { description } : {}),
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
  }
}

export { ModSkillDefaultPriority, ModSkillProvider }
export type { ModSkillCatalogEntry, ModSkillContributionRecord }
