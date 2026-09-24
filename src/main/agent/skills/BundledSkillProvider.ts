import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from '@velaros-ai/agent'
import type { AgentRoleId } from '@velaros-ai/agent/protocol'
import { logRuntime } from '@velaros-ai/core/logger'
import { app } from 'electron'

import {
  BundledSkillDefaultPriority,
  type BundledSkillDefect,
  type BundledSkillRecord,
  BundledSkillsDirectoryName,
  scanBundledSkills,
} from './BundledSkillCatalog'

const log = logRuntime.tag('BundledSkillProvider')

/**
 * 随包内置技能目录的绝对路径；两种形态一个表达式。
 *
 * `app.getAppPath()` 在开发下是仓库根、打包后是 `…/Resources/app.asar`，而 `resources/skills/` 在
 * 两边都以同一个相对路径存在（打包由 `electron-builder.yml` 的 `files:` 收进 asar）。asar 内的
 * 路径对主进程 `node:fs` 是透明的，读取与 stat 都照常工作，且受 asar 完整性校验保护——随包技能
 * 是要进系统提示的文本，让它待在**用户改不动**的地方比落到 userData 更合适。
 *
 * `process.cwd()` 是兜底：headless / 脚本形态下 `app` 可能给出别的根，但 cwd 就是仓库根。
 * 两个候选都不存在时返回 null，провider 退化成"零个随包技能"并留一条警告——不抛。
 */
function resolveBundledSkillsRoot(): Nullable<string> {
  const candidates: string[] = []
  try {
    candidates.push(join(app.getAppPath(), BundledSkillsDirectoryName))
  } catch (error) {
    // arch-guard:silent-catch-ok 非 Electron 宿主（脚本/测试装配）里 app 不可用；这不是错误，
    // 只是少一个候选根，下面的 cwd 候选照常生效。
    log.debug('app.getAppPath 不可用，随包技能只从 cwd 候选解析', { error })
  }
  candidates.push(join(process.cwd(), BundledSkillsDirectoryName))

  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/** 技能页 / IPC 用的窄视图：解析记录 + 当前启停位。 */
interface BundledSkillCatalogEntry extends BundledSkillRecord {
  enabled: boolean
}

interface BundledSkillProviderDependencies {
  roleIds: readonly AgentRoleId[]
  /**
   * 启停位读取口——**刻意由宿主递入用户技能仓库的那一份**。
   *
   * 随包目录在打包形态下是只读的（asar 内），停用位不可能写在它旁边；而"内置技能不能停用"
   * 是不可接受的产品后果。于是启停状态统一落用户技能目录的 `.disabled-skills.json`：那个文件
   * 按 id 记录，不要求同名文件真的存在，因此天然能收纳随包技能的停用位。技能页的
   * `Skill_SetEnabled` 走的正是同一个仓库（mod 没命中就落文件仓库），无需第三条开关通道。
   */
  isSkillEnabled: (id: string) => boolean
  /** 启停状态的版本指纹（用户技能仓库的 version()）；不接进来，拨完开关要等下次重载才生效。 */
  enabledStateVersion: () => string
}

/**
 * 随包内置技能供应方：`resources/skills/` 里的 markdown 随应用发布，**开箱即在，不需要安装**。
 *
 * ## 为什么需要它（这就是"门绿但运行时 404"的修法）
 * 工具契约用 `usageSkillId` 往技能指路（模型看到的是"深度用法先读 skill:x"），但在此之前技能库
 * 只有两个来源：用户手写的 `storage/skills/*.md` 与 mod 贡献。`resources/skills/` 既不打进包也没有
 * 播种，于是默认路径上那些指针**必然** 404——而 `check:tool-budget` 当时只验仓库里文件存在，
 * 门是绿的。补上这一路来源，指针在开发与打包两种形态下都落地。
 *
 * ## 三来源的重名裁决（同 id 谁赢）
 * 技能库"后注册者覆盖先注册者"，装配序在 `legacy/execution/Runtime.ts` 写死为
 * **随包内置 → mod → 用户文件**，因此优先级是：
 *
 *   用户手写文件 > mod（含技能市场装来的） > 随包内置
 *
 * 判据是"意图的显式程度"：用户亲手写在 `storage/skills/` 里的那份是最强意图；从市场装一份
 * 同 id 技能是明确的"我要这个版本"，因此它压过随包的旧副本（市场同时也就成了随包技能的升级
 * 通道）；随包内置是缺省值，谁都可以覆盖它。技能页与 IPC 列表按同一顺序去重，列表里因此
 * 不会出现两条同名技能。
 *
 * ## 停用而不是删除
 * 随包技能不可删（删不掉——它在 asar 里），但**可停用**：启停位落用户技能仓库的状态文件，
 * 技能页的开关照常工作。"内置"意味着不用装，不意味着关不掉。
 *
 * ## sourceKind='builtin' 的两个后果（都是想要的）
 *  - 技能页标"官方"徽标、不给删除/定位文件入口；
 *  - `SkillLoadConfirmation` 对 builtin 免二次确认——随包文本是一方内容，不该每次读都弹卡。
 *  另一面：`skillKind` 一律 capability（指针 + 按需读取），随包身份不换取全文常驻档，
 *  全文常驻仍只属于内置角色供应方（`AgentSkillRepository.trustedRoleSkillProviderIds`）。
 */
class BundledSkillProvider implements AgentSkillProvider {
  public readonly id = 'bundled-skills'
  public readonly kind: AgentSkillProvider['kind'] = 'builtin'
  public readonly label = '随包技能'

  private readonly roleIds: readonly AgentRoleId[]
  private readonly isSkillEnabled: (id: string) => boolean
  private readonly enabledStateVersion: () => string
  /** 已报过的 defect 指纹：同一批坏文件只警告一次，别把每回合的技能重载刷成日志噪音。 */
  private reportedDefectFingerprint: Nullable<string> = null

  constructor(dependencies: BundledSkillProviderDependencies) {
    this.roleIds = dependencies.roleIds
    this.isSkillEnabled = dependencies.isSkillEnabled
    this.enabledStateVersion = dependencies.enabledStateVersion
  }

  public listSkills(): AgentSkillDefinition[] {
    const scan = scanBundledSkills(resolveBundledSkillsRoot())
    this.reportDefects(scan.defects, scan.fingerprint)
    return scan.records.map((record) => this.toDefinition(record))
  }

  public getVersion(): string {
    return [
      scanBundledSkills(resolveBundledSkillsRoot()).fingerprint,
      this.enabledStateVersion(),
    ].join('||')
  }

  /** 技能页 / IPC 用的窄视图（含启停位；正文经 {@link readRaw} 按需取）。 */
  public listCatalog(): BundledSkillCatalogEntry[] {
    return scanBundledSkills(resolveBundledSkillsRoot()).records.map((record) => ({
      ...record,
      enabled: this.isSkillEnabled(record.id),
    }))
  }

  /**
   * 读取随包技能的**原始文件内容**（含 frontmatter），不认得该 id 时返回 null。
   *
   * 给技能页预览与导出用：导出写出去的应当是原文件本身，而不是被剥掉 frontmatter 的正文
   * ——用户导出一份再导入回来，必须还是同一个技能。
   */
  public readRaw(id: string): Nullable<string> {
    const record = scanBundledSkills(resolveBundledSkillsRoot()).records.find(
      (candidate) => candidate.id === id.trim()
    )
    if (!record) return null
    try {
      return readFileSync(record.filePath, 'utf8')
    } catch (error) {
      log.warn('读取随包技能正文失败', { id, error })
      return null
    }
  }

  private toDefinition(record: BundledSkillRecord): AgentSkillDefinition {
    return createSkillDefinition({
      id: record.id,
      label: record.name,
      description: record.description,
      provider: this,
      roleIds: [...this.roleIds],
      priority: record.priority ?? BundledSkillDefaultPriority,
      markdown: record.markdown,
      enabled: this.isSkillEnabled(record.id),
      capabilityScopes: record.spaces,
      argumentHint: record.argumentHint,
      allowedTools: record.allowedTools,
    })
  }

  private reportDefects(defects: readonly BundledSkillDefect[], fingerprint: string): void {
    if (defects.length === 0) {
      this.reportedDefectFingerprint = null
      return
    }
    if (this.reportedDefectFingerprint === fingerprint) return
    this.reportedDefectFingerprint = fingerprint
    log.warn('随包技能有条目被跳过', { defects })
  }
}

export { BundledSkillProvider }
export type { BundledSkillCatalogEntry }
