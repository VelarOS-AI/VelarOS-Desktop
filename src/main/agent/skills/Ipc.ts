import type { SkillFileStore } from '@velaros-ai/agent'
import { formatSkillDisplayMarkdown } from '@velaros-ai/agent'
import type { SkillListRequest } from '@velaros-ai/agent/protocol'
import { isFalse, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { dialog, shell } from 'electron'

import type { DesktopSkillSummary } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'
import type { ModMarketClient } from '../../kernel/ModMarketClient'

import type { BundledSkillProvider } from './BundledSkillProvider'
import type { ModSkillProvider } from './ModSkillProvider'
import {
  toBundledSkillSummary,
  toLocalSkillSummary,
  toModSkillSummary,
} from './SkillSummaryProjection'

function shouldIncludeSkillSummary(
  summary: DesktopSkillSummary,
  request: LooseOptional<SkillListRequest>
): boolean {
  const hiddenAllowed = !!request?.includeHidden || !isFalse(summary.userVisible)
  const disabledAllowed = !!request?.includeDisabled || !isFalse(summary.enabled)
  return hiddenAllowed && disabledAllowed
}

/**
 * 技能的 IPC 面：本地列表/预览/删除/导入导出 + 市场目录/安装/卸载。
 *
 * **一个列表三条来源**：本地文件技能（可增删启停）、激活 mod 贡献的技能（只读，带来源标注）、
 * 随应用发布的随包内置技能（只读，开箱即在）。同 id 时 **本地文件 > mod > 随包内置**——与执行
 * 链路的技能库装配序（`execution/Runtime.ts`）同一条裁决，列表因此不会出现两条同名技能。
 * 三条来源的变化都经 Skill_Changed 推送（随包那条随文件仓库的启停变化一起推）。
 */
class SkillIpc extends IpcEndpoint {
  constructor(
    private readonly store: SkillFileStore,
    private readonly market: ModMarketClient,
    private readonly modSkills: ModSkillProvider,
    private readonly bundledSkills: BundledSkillProvider
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.store.subscribe(() => this.broadcastSkillsChanged())
    this.modSkills.subscribe(() => this.broadcastSkillsChanged())
    this.market.subscribe(() => void this.broadcastMarketChanged())

    this.handleResult(IpcChannel.Skill_List, (_event, request?): DesktopSkillSummary[] =>
      this.listSummaries(request)
    )

    this.handleResult(IpcChannel.Skill_Read, (_event, request): string => {
      const id = this.requireId(request)
      return this.readDisplayMarkdown(id)
    })

    this.handleResult(IpcChannel.Skill_Delete, (_event, request): DesktopSkillSummary[] => {
      const id = this.requireId(request)
      this.store.remove(id)
      return this.listSummaries()
    })

    this.handleResult(IpcChannel.Skill_SetEnabled, (_event, request): DesktopSkillSummary[] => {
      const id = this.requireId(request)
      // 三来源同一个开关口：mod 贡献的技能落该 mod 设置分片里的贡献级停用位；本地文件技能
      // **与随包内置技能**都落文件仓库的停用状态文件——那个文件按 id 记录、不要求同名文件存在，
      // 因此随包技能（在只读的应用包里，旁边写不了状态）复用它就够了，不需要第三条开关通道。
      // 与列表和正文读取共用来源优先级：本地同名文件胜出时，只修改用户正在查看的版本。
      if (this.store.get(id) || !this.modSkills.setEnabled(id, request.enabled)) {
        this.store.setSkillEnabled(id, request.enabled)
      }
      return this.listSummaries({ includeDisabled: true })
    })

    this.handleResult(
      IpcChannel.Skill_ImportFile,
      async (): Promise<Nullable<DesktopSkillSummary>> => {
        const result = await dialog.showOpenDialog({
          title: '本地上传 Skill',
          properties: ['openFile'],
          filters: [{ name: 'Markdown (.md)', extensions: ['md'] }],
        })
        const sourcePath = result.canceled ? null : toNullable(result.filePaths[0])
        if (!sourcePath) return null
        return toLocalSkillSummary(this.store.importFile(sourcePath))
      }
    )

    this.handleResult(IpcChannel.Skill_ExportFile, async (_event, request): Promise<boolean> => {
      const id = this.requireId(request)
      const content = this.readRaw(id)
      const result = await dialog.showSaveDialog({
        title: '导出技能文件',
        defaultPath: `${id}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
      if (result.canceled || !result.filePath) return false
      const { writeFile } = await import('node:fs/promises')
      await writeFile(result.filePath, content, 'utf8')
      return true
    })

    this.handleResult(IpcChannel.Skill_RevealInFolder, (_event, request): void => {
      const id = this.requireId(request)
      const record = this.store.get(id)
      if (!record) {
        throw new AppError('VALIDATION', 'skill-not-found')
      }
      shell.showItemInFolder(record.filePath)
    })

    this.handleResult(IpcChannel.Skill_ListMarket, () => this.market.listCatalog())

    this.handleResult(IpcChannel.Skill_InstallFromMarket, (_event, request): void => {
      // 后台执行；结果经 Skill_MarketChanged / Skill_Changed 推送。
      void this.market.install(this.requireId(request))
    })

    this.handleResult(IpcChannel.Skill_UninstallFromMarket, (_event, request): void => {
      // 市场装来的技能在市场页卸载：两段式卸载走唯一安装器（停用 → 解除登记 → 清产物）。
      void this.market.uninstall(this.requireId(request))
    })
  }

  private requireId(request: LooseOptional<{ id?: string }>): string {
    const id = request?.id?.trim()
    if (!id) {
      throw new AppError('VALIDATION', '缺少技能 id。')
    }
    return id
  }

  private listSummaries(request?: LooseOptional<SkillListRequest>): DesktopSkillSummary[] {
    const fileSummaries = this.store.list().map(toLocalSkillSummary)
    const shadowedIds = new Set(fileSummaries.map((summary) => summary.id))
    // 重名裁决与技能库一致：本地文件版本赢，mod 那条不进列表（诊断在 mod 注册表页可见）。
    const modSummaries = this.modSkills
      .listCatalog()
      .filter((entry) => !shadowedIds.has(entry.id))
      .map(toModSkillSummary)
    for (const summary of modSummaries) shadowedIds.add(summary.id)
    // 随包内置排最后一档：被本地文件或 mod（含市场装来的新版）盖住时不进列表。
    const bundledSummaries = this.bundledSkills
      .listCatalog()
      .filter((entry) => !shadowedIds.has(entry.id))
      .map(toBundledSkillSummary)
    return [...fileSummaries, ...modSummaries, ...bundledSummaries].filter((summary) =>
      shouldIncludeSkillSummary(summary, request)
    )
  }

  /** 正文按来源取，顺序即重名裁决：本地文件 > mod > 随包内置；都没有才报不存在。 */
  private readRaw(id: string): string {
    if (this.store.get(id)) return this.store.readRaw(id)
    const modMarkdown = this.modSkills.readMarkdown(id)
    if (modMarkdown) return modMarkdown
    const bundledMarkdown = this.bundledSkills.readRaw(id)
    // 三条来源都没有时仍然落回文件仓库：由它抛出统一的「技能不存在」错误，别在这里另造一份。
    return bundledMarkdown ?? this.store.readRaw(id)
  }

  private readDisplayMarkdown(id: string): string {
    return formatSkillDisplayMarkdown(this.readRaw(id))
  }

  private broadcastSkillsChanged(): void {
    typedIpc.renderer.broadcast(IpcChannel.Skill_Changed, this.listSummaries())
  }

  private async broadcastMarketChanged(): Promise<void> {
    const catalog = await this.market.listCatalog().catch(() => null)
    if (!catalog) return
    typedIpc.renderer.broadcast(IpcChannel.Skill_MarketChanged, catalog)
  }
}

export { SkillIpc }
