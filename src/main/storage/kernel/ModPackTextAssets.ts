import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentModBindings } from '@velaros-ai/agent'
import type { AgentSkillDefinition } from '@velaros-ai/agent'
import type { SubAgentTypeDescriptor } from '@velaros-ai/agent'
import { parseFrontmatter } from '@velaros-ai/agent'
import { isArray, isEmpty, isNull, Log, optionalWhen } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

/**
 * **纯数据 pack 的正文资产约定** —— 一个 mod 不带代码也能给出技能 / 子 agent 的正文。
 *
 * 为什么需要这一层：`skills` 与 `subAgentTypes` 两轴的**声明**住 manifest，但正文（skill markdown /
 * 子 agent 提示词）按上游契约走「运行态绑定」。绑定通常来自 pack 里的 JS 模块——而市场分发的
 * 技能 / agent 产物只是一份 markdown，**不该为了交付一段文字而被迫携带可执行代码**（那等于把
 * 「装一个技能」升级成「装一段代码」，安全面完全不同）。
 *
 * 于是约定：pack 目录内按轴放正文文件，宿主读文本、合成绑定。
 *
 * ```
 * <pack>/velaros.mod.json          # 声明（身份权威）
 * <pack>/skills/<skillId>.md       # skills 轴正文        → bindings.skills[skillId].markdown
 * <pack>/agents/<typeId>.md        # subAgentTypes 轴正文 → bindings.subAgentTypes[typeId].promptAppend
 * ```
 *
 * 三条纪律：
 * 1. **只读文本，不执行**：本模块只 `readFile`，任何 pack 都不会因此获得代码执行面。
 * 2. **声明仍是权威**：正文只是正文——id / 名称 / 描述 / 能力面全由 manifest 声明与宿主盖章决定
 *    （`ModSkillProvider` / `ModSubAgentTypeProvider` 的既有归一化不变）。
 * 3. **键必须是安全路径段**：manifest 里的 id 是外来数据，`../` 之类一律不解析（回 null 跳过），
 *    正文查找因此永远落在 pack 目录内。
 */

/** 正文文件的目录名（按轴分）：技能 → `skills/`，子 agent 类型 → `agents/`。 */
const ModPackTextAssetDirs = {
  skills: 'skills',
  subAgentTypes: 'agents',
} as const

type ModPackTextAssetAxis = keyof typeof ModPackTextAssetDirs

/** 安全路径段：字母数字起头 + `.`/`_`/`-`；`..` 与分隔符一律不通过。 */
const SafeAssetKeyPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u

/** 正文文件相对 pack 目录的 POSIX 路径；键不是安全路径段时回 null（不解析、不报错）。 */
function resolveModPackTextAssetPath(axis: ModPackTextAssetAxis, key: string): Nullable<string> {
  const trimmed = key.trim()
  if (!SafeAssetKeyPattern.test(trimmed) || trimmed.includes('..')) return null
  return `${ModPackTextAssetDirs[axis]}/${trimmed}.md`
}

/** 取 manifest 信封里某轴的条目主键清单（外来 JSON，按 unknown 读；坏值当缺席）。 */
function listDeclaredKeys(envelope: unknown, axis: ModPackTextAssetAxis): readonly string[] {
  const agent = asRecord(asRecord(envelope)?.agent)
  const contributes = asRecord(agent?.contributes)
  const entries = contributes?.[axis]
  if (!isArray(entries)) return []
  return entries.flatMap((entry) => {
    const id = readString(asRecord(entry), 'id')?.trim()
    return id ? [id] : []
  })
}

/** 读一份正文并剥掉 frontmatter（frontmatter 是文件式产物的元数据，不该进提示词）。 */
async function readTextAssetBody(
  packDirectory: string,
  relativePath: string
): Promise<Nullable<string>> {
  const raw = await readFile(join(packDirectory, relativePath), 'utf8').catch(() => null)
  if (isNull(raw)) return null
  const body = parseFrontmatter(raw).body.trim()
  return body || null
}

/**
 * 按约定读出一个 pack 的正文绑定；一条都没读到时回 undefined（=纯声明 pack，交上游按缺绑定处理）。
 *
 * 读不到某一条不是错误：声明了正文文件却没放，上游 / 落点会给「缺绑定」诊断（`ModSkillProvider`
 * 的 `skill-binding-missing`），比在这里抛错更能指到病因。
 */
async function loadModPackTextBindings(input: {
  packDirectory: string
  /** 整份 `velaros.mod.json` 信封（本模块只读 `agent.contributes` 的主键）。 */
  envelope: unknown
}): Promise<AgentModBindings | undefined> {
  const log = Log.tag('ModPackTextAssets')
  const skills: Record<string, AgentSkillDefinition> = {}
  const subAgentTypes: Record<string, SubAgentTypeDescriptor> = {}

  for (const key of listDeclaredKeys(input.envelope, 'skills')) {
    const relativePath = resolveModPackTextAssetPath('skills', key)
    if (!relativePath) {
      log.warn('mods.text_asset_key_unsafe', { axis: 'skills', key })
      continue
    }
    const markdown = await readTextAssetBody(input.packDirectory, relativePath)
    if (!markdown) continue
    // 除正文外一律给宿主中性缺省：`ModSkillProvider` 会用声明与宿主盖章覆盖这些字段。
    skills[key] = {
      id: key,
      label: key,
      sourceKind: 'plugin',
      sourceId: 'agent-mods',
      roleIds: [],
      priority: 70,
      userVisible: true,
      markdown,
      enabled: true,
      skillKind: 'capability',
      // 中性载荷不拥有空间声明；ModSkillProvider 只采信 manifest 的必填 spaces。
      capabilityScopes: [],
    }
  }

  for (const key of listDeclaredKeys(input.envelope, 'subAgentTypes')) {
    const relativePath = resolveModPackTextAssetPath('subAgentTypes', key)
    if (!relativePath) {
      log.warn('mods.text_asset_key_unsafe', { axis: 'subAgentTypes', key })
      continue
    }
    const promptAppend = await readTextAssetBody(input.packDirectory, relativePath)
    if (!promptAppend) continue
    // 上游把本轴载荷类型钉成完整 descriptor，但宿主（P5 二波判决）**只采信 promptAppend**：
    // 路由面全部由宿主盖章，多给一个字段就会被记成「绑定字段被忽略」诊断。因此刻意只交这一个
    // 字段（上游若把轴载荷放宽成窄类型，这处断言即可删除）。
    subAgentTypes[key] = { promptAppend } as SubAgentTypeDescriptor
  }

  const hasSkills = !isEmpty(Object.keys(skills))
  const hasSubAgentTypes = !isEmpty(Object.keys(subAgentTypes))
  if (!hasSkills && !hasSubAgentTypes) return undefined
  return {
    skills: optionalWhen(hasSkills, skills),
    subAgentTypes: optionalWhen(hasSubAgentTypes, subAgentTypes),
  }
}

export {
  loadModPackTextBindings,
  ModPackTextAssetDirs,
  resolveModPackTextAssetPath,
}
export type { ModPackTextAssetAxis }
