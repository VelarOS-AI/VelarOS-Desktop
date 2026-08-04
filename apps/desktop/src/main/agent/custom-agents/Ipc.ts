import type { CustomSubAgentDescriptor } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import { dialog, shell } from 'electron'

import type { DesktopCustomAgentDescriptor } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'
import type { ModMarketClient } from '../../kernel/ModMarketClient'
import type {
  ModSubAgentTypeCatalogEntry,
  ModSubAgentTypeProvider,
} from '../sub-agents/ModSubAgentTypeProvider'

import type { CustomAgentFileStore } from './CustomAgentFileStore'

function toFileDescriptor(record: CustomSubAgentDescriptor): DesktopCustomAgentDescriptor {
  return { ...record, manageable: true }
}

/**
 * mod 贡献的子 agent 类型摘要：只读条目。
 *
 * 编辑 / 删除 / 定位文件都归 mod 生命周期（mod 注册表页那一份开关），agents 页不给第二套入口——
 * 一件事一个开关，否则「agents 页删掉了但 mod 还装着」会长出第二份真相。
 */
function toModDescriptor(entry: ModSubAgentTypeCatalogEntry): DesktopCustomAgentDescriptor {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    base: entry.base,
    // mod 类型没有落盘时间（正文随 mod 走）；渲染层据此不显示更新时间。
    updatedAt: 0,
    sourceModId: entry.modId,
    manageable: false,
  }
}

/**
 * 自定义子智能体的 IPC 面：本地列表/预览/保存/删除/导入 + 目录定位 + 市场目录/安装/卸载。
 *
 * **一张表两个来源**：本地文件 agent（可增删改）与激活 mod 贡献的子 agent 类型（只读，带来源标注）。
 * 同 id 时本地文件那份赢——与派发链路的类型表裁决同一条（mod 供应方把被盖住的条目摘出可见集），
 * 因此列表里不会出现两条同名 agent。两个来源的变化都经 CustomAgent_Changed 推送。
 */
class CustomAgentIpc extends IpcEndpoint {
  constructor(
    private readonly store: CustomAgentFileStore,
    private readonly market: ModMarketClient,
    private readonly modTypes: ModSubAgentTypeProvider
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.store.subscribe(() => this.broadcastChanged())
    this.modTypes.subscribe(() => this.broadcastChanged())
    this.market.subscribe(() => void this.broadcastMarketChanged())

    this.handleResult(IpcChannel.CustomAgent_List, (): DesktopCustomAgentDescriptor[] =>
      this.listDescriptors()
    )

    this.handleResult(IpcChannel.CustomAgent_Read, (_event, request): string =>
      this.readRaw(this.requireId(request))
    )

    this.handleResult(
      IpcChannel.CustomAgent_Save,
      (_event, request): DesktopCustomAgentDescriptor => {
        const content = request?.content?.trim()
        if (!content) {
          throw new AppError('VALIDATION', '缺少自定义子智能体内容。')
        }
        const record = this.store.saveContent(content, { id: request.id?.trim() || undefined })
        return toFileDescriptor({
          id: record.id,
          name: record.name,
          description: record.description,
          base: record.base,
          updatedAt: record.updatedAt,
        })
      }
    )

    this.handleResult(
      IpcChannel.CustomAgent_Delete,
      (_event, request): DesktopCustomAgentDescriptor[] => {
        this.store.remove(this.requireId(request))
        return this.listDescriptors()
      }
    )

    this.handleResult(
      IpcChannel.CustomAgent_ImportFile,
      async (): Promise<Nullable<DesktopCustomAgentDescriptor>> => {
        const result = await dialog.showOpenDialog({
          title: '本地导入自定义子智能体',
          properties: ['openFile'],
          filters: [{ name: 'Markdown (.md)', extensions: ['md'] }],
        })
        const sourcePath = result.canceled ? null : (result.filePaths[0] ?? null)
        if (!sourcePath) return null
        const record = this.store.importFile(sourcePath)
        return toFileDescriptor({
          id: record.id,
          name: record.name,
          description: record.description,
          base: record.base,
          updatedAt: record.updatedAt,
        })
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

    this.handleResult(IpcChannel.CustomAgent_UninstallFromMarket, (_event, request): void => {
      // 市场装来的 agent 在市场页卸载：两段式卸载走唯一安装器（停用 → 解除登记 → 清产物）。
      void this.market.uninstall(this.requireId(request))
    })
  }

  private requireId(request: LooseOptional<{ id?: string }>): string {
    const id = request?.id?.trim()
    if (!id) {
      throw new AppError('VALIDATION', '缺少自定义子智能体 id。')
    }
    return id
  }

  private listDescriptors(): DesktopCustomAgentDescriptor[] {
    return [
      ...this.store.listDescriptors().map(toFileDescriptor),
      ...this.modTypes.listCatalog().map(toModDescriptor),
    ]
  }

  /** 正文按来源取：本地文件优先，其次 mod 类型的提示词；都没有才报不存在。 */
  private readRaw(id: string): string {
    if (!this.store.get(id) && this.modTypes.getDescriptor(id)) {
      // mod 类型允许是纯数据贡献（只声明能力面、不给提示词），此时正文为空而不是「不存在」。
      return this.modTypes.readPromptMarkdown(id) ?? ''
    }
    return this.store.readRaw(id)
  }

  private broadcastChanged(): void {
    typedIpc.renderer.broadcast(IpcChannel.CustomAgent_Changed, this.listDescriptors())
  }

  private async broadcastMarketChanged(): Promise<void> {
    const catalog = await this.market.listCatalog().catch(() => null)
    if (!catalog) return
    typedIpc.renderer.broadcast(IpcChannel.CustomAgent_MarketChanged, catalog)
  }
}

export { CustomAgentIpc }
