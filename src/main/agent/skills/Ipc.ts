import { BrowserWindow, dialog, shell } from 'electron'

import { AppError } from '@velaros/core/error'
import type { SkillSummary } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'

import type { SkillFileRecord, SkillFileStore } from './SkillFileStore'
import type { SkillMarketClient } from './SkillMarketClient'

function toSummary(record: SkillFileRecord): SkillSummary {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    version: record.version,
    updatedAt: record.updatedAt,
  }
}

/**
 * 文件式技能的 IPC 面：本地列表/预览/删除/导入导出 + 市场目录/安装。
 * 本地与市场的变化分别经 Skill_Changed / Skill_MarketChanged 推送。
 */
class SkillIpc extends IpcEndpoint {
  constructor(
    private readonly store: SkillFileStore,
    private readonly market: SkillMarketClient
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.store.subscribe(() => this.broadcastSkillsChanged())
    this.market.subscribe(() => void this.broadcastMarketChanged())

    this.handleResult(IpcChannel.Skill_List, (): SkillSummary[] => this.listSummaries())

    this.handleResult(IpcChannel.Skill_Read, (_event, request): string => this.store.readRaw(this.requireId(request)))

    this.handleResult(IpcChannel.Skill_Delete, (_event, request): SkillSummary[] => {
      this.store.remove(this.requireId(request))
      return this.listSummaries()
    })

    this.handleResult(
      IpcChannel.Skill_ImportFile,
      async (): Promise<Nullable<SkillSummary>> => {
        const result = await dialog.showOpenDialog({
          title: '本地上传 Skill',
          properties: ['openFile'],
          filters: [{ name: 'Markdown (.md)', extensions: ['md'] }],
        })
        const sourcePath = result.canceled ? null : (result.filePaths[0] ?? null)
        if (!sourcePath) return null
        return toSummary(this.store.importFile(sourcePath))
      }
    )

    this.handleResult(IpcChannel.Skill_ExportFile, async (_event, request): Promise<boolean> => {
      const id = this.requireId(request)
      const content = this.store.readRaw(id)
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
      const record = this.store.get(this.requireId(request))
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

  private listSummaries(): SkillSummary[] {
    return this.store.list().map(toSummary)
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
