import { BrowserWindow, dialog, shell } from 'electron'

import { isFalse, toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { SkillListRequest, SkillSummary } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'

import type { BundledSkillCatalogEntry } from './BundledSkillCatalog'
import {
  getBundledSkillSystemKind,
  isOptionalEnhancementBundledSkill,
  isSystemBoundBundledSkill,
} from './BundledSkillCatalog'
import {
  formatSkillDisplayMarkdown,
  parseFrontmatter,
  type SkillFileRecord,
  type SkillFileStore,
} from './SkillFileStore'
import type { SkillMarketClient } from './SkillMarketClient'

type BundledSkillCatalogSource = () => readonly BundledSkillCatalogEntry[]

function toSummary(record: SkillFileRecord): SkillSummary {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    version: record.version,
    updatedAt: record.updatedAt,
    sourceKind: 'global',
    userVisible: true,
    enabled: record.enabled,
    toggleable: true,
    deletable: true,
    revealable: true,
  }
}

function toBundledSummary(
  entry: BundledSkillCatalogEntry,
  persistedEnabled: boolean
): SkillSummary {
  const { data } = parseFrontmatter(entry.content)
  const optionalEnhancement = isOptionalEnhancementBundledSkill(entry)
  return {
    id: entry.id,
    name: data.name?.trim() || entry.id,
    description: data.description?.trim() ?? '',
    version: data.version?.trim() || entry.version,
    updatedAt: 0,
    sourceKind: 'builtin',
    systemKind: getBundledSkillSystemKind(entry),
    userVisible: optionalEnhancement,
    enabled: optionalEnhancement ? persistedEnabled : true,
    toggleable: optionalEnhancement,
    deletable: false,
    revealable: false,
    workspaceSpaces: entry.workspaceSpaces ? [...entry.workspaceSpaces] : [],
  }
}

function shouldIncludeSkillSummary(
  summary: SkillSummary,
  request: LooseOptional<SkillListRequest>
): boolean {
  const hiddenAllowed = !!request?.includeHidden || !isFalse(summary.userVisible)
  const disabledAllowed = !!request?.includeDisabled || !isFalse(summary.enabled)
  return hiddenAllowed && disabledAllowed
}

/**
 * 文件式技能的 IPC 面：本地列表/预览/删除/导入导出 + 市场目录/安装。
 * 本地与市场的变化分别经 Skill_Changed / Skill_MarketChanged 推送。
 */
class SkillIpc extends IpcEndpoint {
  constructor(
    private readonly store: SkillFileStore,
    private readonly market: SkillMarketClient,
    private readonly bundledSkills: BundledSkillCatalogSource = () => []
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.store.subscribe(() => this.broadcastSkillsChanged())
    this.market.subscribe(() => void this.broadcastMarketChanged())

    this.handleResult(IpcChannel.Skill_List, (_event, request?): SkillSummary[] =>
      this.listSummaries(request)
    )

    this.handleResult(IpcChannel.Skill_Read, (_event, request): string => {
      const id = this.requireId(request)
      return this.readDisplayMarkdown(id)
    })

    this.handleResult(IpcChannel.Skill_Delete, (_event, request): SkillSummary[] => {
      const id = this.requireId(request)
      if (this.getBundledSkill(id)) {
        throw new AppError('VALIDATION', 'builtin-skill-readonly')
      }
      this.store.remove(id)
      return this.listSummaries()
    })

    this.handleResult(IpcChannel.Skill_SetEnabled, (_event, request): SkillSummary[] => {
      const id = this.requireId(request)
      const bundled = this.getBundledSkill(id)
      if (bundled && isSystemBoundBundledSkill(bundled)) {
        throw new AppError('VALIDATION', 'builtin-skill-readonly')
      }
      this.store.setSkillEnabled(id, request.enabled)
      return this.listSummaries({ includeDisabled: true })
    })

    this.handleResult(IpcChannel.Skill_ImportFile, async (): Promise<Nullable<SkillSummary>> => {
      const result = await dialog.showOpenDialog({
        title: '本地上传 Skill',
        properties: ['openFile'],
        filters: [{ name: 'Markdown (.md)', extensions: ['md'] }],
      })
      const sourcePath = result.canceled ? null : toNullable(result.filePaths[0])
      if (!sourcePath) return null
      return toSummary(this.store.importFile(sourcePath))
    })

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
      if (this.getBundledSkill(id)) {
        throw new AppError('VALIDATION', 'builtin-skill-readonly')
      }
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
  }

  private requireId(request: LooseOptional<{ id?: string }>): string {
    const id = request?.id?.trim()
    if (!id) {
      throw new AppError('VALIDATION', '缺少技能 id。')
    }
    return id
  }

  private listSummaries(request?: LooseOptional<SkillListRequest>): SkillSummary[] {
    return [
      ...this.getBundledSkills().map((entry) =>
        toBundledSummary(entry, this.store.isSkillEnabled(entry.id))
      ),
      ...this.store
        .list()
        .filter((record) => !this.getBundledSkill(record.id))
        .map(toSummary),
    ].filter((summary) => shouldIncludeSkillSummary(summary, request))
  }

  private getBundledSkills(): readonly BundledSkillCatalogEntry[] {
    return this.bundledSkills()
  }

  private getBundledSkill(id: string): Nullable<BundledSkillCatalogEntry> {
    return toNullable(this.getBundledSkills().find((skill) => skill.id === id))
  }

  private readRaw(id: string): string {
    const bundled = this.getBundledSkill(id)
    if (bundled) return bundled.content
    return this.store.readRaw(id)
  }

  private readDisplayMarkdown(id: string): string {
    return formatSkillDisplayMarkdown(this.readRaw(id))
  }

  private broadcastSkillsChanged(): void {
    const payload = this.listSummaries()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      typedIpc.renderer.send(window.webContents, IpcChannel.Skill_Changed, payload)
    }
  }

  private async broadcastMarketChanged(): Promise<void> {
    const catalog = await this.market.listCatalog().catch(() => null)
    if (!catalog) return
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      typedIpc.renderer.send(window.webContents, IpcChannel.Skill_MarketChanged, catalog)
    }
  }
}

export { SkillIpc }
