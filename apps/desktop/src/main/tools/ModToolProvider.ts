import type { AgentModAxisRecord } from '@velaros-ai/agent'
import type { AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import type { ToolCategoryId } from '@velaros-ai/core/types'

import type { ToolProvider, ToolRegistration } from './Provider'
import { isKnownToolCategoryId, resolveToolCategoryId } from './ToolCollections'

/** 工具轴的一条贡献记录：声明（manifest 权威，带类别）+ 运行态载荷 + 贡献者身份。 */
type ModToolContributionRecord = AgentModAxisRecord<'tools'>

/** mod 贡献工具的兜底类别：manifest 未声明类别、或声明了未注册类别时按通用工具归类。 */
const ModToolFallbackCategoryId: ToolCategoryId = 'general'

/**
 * Agent mod 贡献工具的 provider。
 *
 * 内容随 mod 装载/停用变化，因此工具集合可变：装配层每次投影后 `setTools` 再
 * `registerProvider` 一次即可（Registry 按 provider id 先卸旧再注册新）。
 *
 * **入参是带声明的贡献记录，不是 `Record<name, VelaTool>`**（判决，别退回去）：类别归属只有
 * manifest 说得清，而 `projectAgentModTools()` 只回运行态载荷，声明连带 `categoryId` 一起丢失。
 * 丢了之后每个 mod 工具都落进 `general`，后果不是「分组难看」而是**整套按类别把门的判定失效**：
 * `general` 的 scope 是 shared，于是 game 工具在任何空间都不被空间隔离剥掉、会话级
 * `hasToolCategoryAccess('game')` 也管不到它们。补一张「工具名 → 类别」的本地覆盖表能治当下
 * 这一个 mod，但那正是「抄一份闭集，它不跟着注册表长」——下一个 mod 会再漏一次。
 */
class ModToolProvider implements ToolProvider {
  public readonly id = 'agent-mods'
  public readonly kind: ToolProvider['kind'] = 'plugin'
  public readonly label = 'Agent mods'
  public readonly override = true

  private records: readonly ModToolContributionRecord[] = []

  /** 落地一批 mod 工具贡献；回本次落地诊断（缺绑定 / 声明了未注册类别）。 */
  public setTools(records: readonly ModToolContributionRecord[]): readonly AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    const landed: ModToolContributionRecord[] = []

    for (const record of records) {
      if (!record.payload) {
        diagnostics.push({
          code: 'desktop.mod.tool-binding-missing',
          message: `mod「${record.modId}」声明了工具「${record.key}」但没给运行态绑定，该工具不进注册表。`,
          path: `contributes.tools.${record.key}`,
          modId: record.modId,
        })
        continue
      }
      const declaredCategoryId = record.declaration.categoryId
      if (declaredCategoryId && !isKnownToolCategoryId(declaredCategoryId)) {
        diagnostics.push({
          code: 'desktop.mod.tool-category-unknown',
          message: `mod「${record.modId}」的工具「${record.key}」声明了未注册的类别「${declaredCategoryId}」，本次按 ${ModToolFallbackCategoryId} 归类。`,
          path: `contributes.tools.${record.key}.categoryId`,
          modId: record.modId,
        })
      }
      landed.push(record)
    }

    this.records = landed
    return diagnostics
  }

  public get size(): number {
    return this.records.length
  }

  public listTools(): ToolRegistration[] {
    return this.records.flatMap((record): ToolRegistration[] => {
      if (!record.payload) return []
      const declaredCategoryId = record.declaration.categoryId
      const fallbackCategoryId =
        declaredCategoryId && isKnownToolCategoryId(declaredCategoryId)
          ? declaredCategoryId
          : ModToolFallbackCategoryId
      return [
        {
          name: record.key,
          tool: record.payload,
          categoryId: resolveToolCategoryId(record.key, fallbackCategoryId),
        },
      ]
    })
  }
}

export { ModToolFallbackCategoryId, ModToolProvider }
export type { ModToolContributionRecord }
