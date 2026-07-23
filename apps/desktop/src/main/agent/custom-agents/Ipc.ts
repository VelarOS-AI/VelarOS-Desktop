import { BrowserWindow, dialog, shell } from 'electron'

import { AppError } from '@velaros/core/error'
import type { CustomSubAgentDescriptor } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'

import type { CustomAgentFileStore } from './CustomAgentFileStore'
import type { CustomAgentMarketClient } from './CustomAgentMarketClient'

/**
 * 文件式自定义子智能体的 IPC 面：本地列表/预览/保存/删除/导入 + 目录定位 + 市场目录/安装。
 * 本地与市场的变化分别经 CustomAgent_Changed / CustomAgent_MarketChanged 推送。
 */
class CustomAgentIpc extends IpcEndpoint {
  constructor(
    private readonly store: CustomAgentFileStore,
    private readonly market: CustomAgentMarketClient
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.store.subscribe(() => this.broadcastChanged())
    this.market.subscribe(() => void this.broadcastMarketChanged())

    this.handleResult(IpcChannel.CustomAgent_List, (): CustomSubAgentDescriptor[] =>
      this.store.listDescriptors()
    )

    this.handleResult(IpcChannel.CustomAgent_Read, (_event, request): string =>
      this.store.readRaw(this.requireId(request))
    )

    this.handleResult(
      IpcChannel.CustomAgent_Save,
      (_event, request): CustomSubAgentDescriptor => {
        const content = request?.content?.trim()
        if (!content) {
          throw new AppError('VALIDATION', '缺少自定义子智能体内容。')
        }
        const record = this.store.saveContent(content, { id: request.id?.trim() || undefined })
        return {
          id: record.id,
          name: record.name,
          description: record.description,
          base: record.base,
          updatedAt: record.updatedAt,
        }
      }
    )

    this.handleResult(
      IpcChannel.CustomAgent_Delete,
      (_event, request): CustomSubAgentDescriptor[] => {
        this.store.remove(this.requireId(request))
        return this.store.listDescriptors()
      }
    )

    this.handleResult(
      IpcChannel.CustomAgent_ImportFile,
      async (): Promise<Nullable<CustomSubAgentDescriptor>> => {
        const result = await dialog.showOpenDialog({
          title: '本地导入自定义子智能体',
          properties: ['openFile'],
          filters: [{ name: 'Markdown (.md)', extensions: ['md'] }],
        })
        const sourcePath = result.canceled ? null : (result.filePaths[0] ?? null)
        if (!sourcePath) return null
        const record = this.store.importFile(sourcePath)
        return {
          id: record.id,
          name: record.name,
          description: record.description,
          base: record.base,
          updatedAt: record.updatedAt,
        }
      }
    )

    this.handleResult(IpcChannel.CustomAgent_RevealInFolder, (_event, request): void => {
      const record = this.store.get(this.requireId(request))
      if (!record) {
        throw new AppError('VALIDATION', 'custom-agent-not-found')
      }
      shell.showItemInFolder(record.filePath)
    })

    this.handleResult(IpcChannel.CustomAgent_ListMarket, () => this.market.listCatalog())

    this.handleResult(IpcChannel.CustomAgent_InstallFromMarket, (_event, request): void => {
      // 后台执行；结果经 CustomAgent_MarketChanged / CustomAgent_Changed 推送。
      void this.market.install(this.requireId(request))
    })
  }

  private requireId(request: LooseOptional<{ id?: string }>): string {
    const id = request?.id?.trim()
    if (!id) {
      throw new AppError('VALIDATION', '缺少自定义子智能体 id。')
    }
    return id
  }

  private broadcastChanged(): void {
    const payload = this.store.listDescriptors()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      typedIpc.renderer.send(window.webContents, IpcChannel.CustomAgent_Changed, payload)
    }
  }

  private async broadcastMarketChanged(): Promise<void> {
    const catalog = await this.market.listCatalog().catch(() => null)
    if (!catalog) return
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      typedIpc.renderer.send(window.webContents, IpcChannel.CustomAgent_MarketChanged, catalog)
    }
  }
}

export { CustomAgentIpc }
