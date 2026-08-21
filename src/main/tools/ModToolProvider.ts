import type { AgentModAxisRecord } from '@velaros-ai/agent'
import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'
import type { AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import type { ToolProvider, ToolRegistration } from './Provider'
import { isKnownToolCategoryId } from './ToolCollections'

/** 工具轴的一条贡献记录：声明（manifest 权威，带类别）+ 运行态载荷 + 贡献者身份。 */
type ModToolContributionRecord = AgentModAxisRecord<'tools'>

/**
 * Agent mod 贡献工具的 provider。
 *
 * 内容随 mod 装载/停用变化，因此工具集合可变：装配层每次投影后 `setTools` 再
 * `registerProvider` 一次即可（Registry 按 provider id 先卸旧再注册新）。
 *
 * **入参是带声明的贡献记录，不是 `Record<name, VelaTool>`**（判决，别退回去）：类别归属只有
 * manifest 说得清，而 `projectAgentModTools()` 只回运行态载荷，声明连带 `categoryId` 一起丢失。
 * 丢了之后每个 mod 工具都落进 `general`，后果不是「分组难看」而是**整套按类别把门的判定失效**：
 * `general` 的 scope 是 shared，于是领域工具在任何空间都不被空间隔离剥掉、会话级
 * `hasToolCategoryAccess(categoryId)` 也管不到它们。补一张「工具名 → 类别」的本地覆盖表能治当下
 * 这一个 mod，但那正是「抄一份闭集，它不跟着注册表长」——下一个 mod 会再漏一次。
 */
class ModToolProvider implements ToolProvider {
  public readonly id = 'agent-mods'
  public readonly kind: ToolProvider['kind'] = 'plugin'
  public readonly label = 'Agent mods'
  public readonly override = true

  private records: readonly ModToolContributionRecord[] = []
  private categoryIds = new Set<ToolCategoryId>()

  /** 原子落地同一 generation 的类别与工具；无类别归属的工具 fail-closed。 */
  public setSurface(
    records: readonly ModToolContributionRecord[],
    surface: AgentModSurfaceSnapshot
  ): readonly AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    const landed: ModToolContributionRecord[] = []
    this.categoryIds = new Set(Object.keys(surface.toolCategories))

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
      if (!declaredCategoryId) {
        diagnostics.push({
          code: 'desktop.mod.tool-category-missing',
          message: `mod「${record.modId}」的工具「${record.key}」没有声明职责类别，拒绝注册。`,
          path: `contributes.tools.${record.key}.categoryId`,
          modId: record.modId,
        })
        continue
      }
      if (!this.isRegisteredCategory(declaredCategoryId)) {
        diagnostics.push({
          code: 'desktop.mod.tool-category-unknown',
          message: `mod「${record.modId}」的工具「${record.key}」引用了未注册的类别「${declaredCategoryId}」，拒绝注册。`,
          path: `contributes.tools.${record.key}.categoryId`,
          modId: record.modId,
        })
        continue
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
      if (!declaredCategoryId || !this.isRegisteredCategory(declaredCategoryId)) return []
      return [
        {
          name: record.key,
          tool: record.payload,
          categoryId: declaredCategoryId,
        },
      ]
    })
  }

  private isRegisteredCategory(categoryId: string): categoryId is ToolCategoryId {
    return isKnownToolCategoryId(categoryId) || this.categoryIds.has(categoryId)
  }
}

export { ModToolProvider }
export type { ModToolContributionRecord }
