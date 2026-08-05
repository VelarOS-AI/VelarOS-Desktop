import type { SkillFileRecord, SkillFileStore } from '@velaros-ai/agent'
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

import type { ModSkillCatalogEntry, ModSkillProvider } from './ModSkillProvider'

function toSummary(record: SkillFileRecord): DesktopSkillSummary {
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

/**
 * mod 技能的摘要：**可停用**、不可删、不可定位文件。
 *
 * 启停给到技能页是刻意的（贡献级停用是一等概念）：mod 级 `enabled` 回答「装没装 / 加不加载」，
 * 贡献级 disabled 回答「这一条要不要用」，两者是包含关系不是竞争关系——一个多技能 mod 里
 * 「停用这条技能」与「停用整个 mod」本来就是两件事。此前这里写死 `toggleable: false`，
 * 于是从技能市场装来的技能想临时关掉，用户得先学会「原来技能是 mod」，再去被文档自己称作
 * 高级视图的 mod 注册表里翻那个 id——「不给普通用户强加 mod 心智」的裁决在最日常的动作上失守。
 *
 * 删除 / 定位文件仍归 mod 生命周期：那两件事动的是安装物，技能页不该有第二套安装器。
 */
function toModSummary(entry: ModSkillCatalogEntry): DesktopSkillSummary {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    version: null,
    updatedAt: 0,
    sourceKind: 'plugin',
    sourceModId: entry.modId,
    userVisible: entry.userVisible,
    enabled: entry.enabled,
    toggleable: true,
    deletable: false,
    revealable: false,
  }
}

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
 * **一个列表两个来源**：本地文件技能（可增删启停）与激活 mod 贡献的技能（只读，带来源标注）。
 * 同 id 时本地文件技能赢——与执行链路的技能库装配序同一条裁决，列表因此不会出现两条同名技能。
 * 两个来源的变化都经 Skill_Changed 推送。
 */
class SkillIpc extends IpcEndpoint {
  constructor(
    private readonly store: SkillFileStore,
    private readonly market: ModMarketClient,
    private readonly modSkills: ModSkillProvider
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
      // 两来源同一个开关口：本地文件技能落文件仓库的 enabled 位，mod 贡献的技能落该 mod
      // 设置分片里的贡献级停用位。先问 mod 供应方（它认得这个 id 才算命中），没命中再落文件。
      if (!this.modSkills.setEnabled(id, request.enabled)) {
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
        return toSummary(this.store.importFile(sourcePath))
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
    const fileSummaries = this.store.list().map(toSummary)
    const fileSkillIds = new Set(fileSummaries.map((summary) => summary.id))
    // 重名裁决与技能库一致：本地文件版本赢，mod 那条不进列表（诊断在 mod 注册表页可见）。
    const modSummaries = this.modSkills
      .listCatalog()
      .filter((entry) => !fileSkillIds.has(entry.id))
      .map(toModSummary)
    return [...fileSummaries, ...modSummaries].filter((summary) =>
      shouldIncludeSkillSummary(summary, request)
    )
  }

  /** 正文按来源取：本地文件优先，其次 mod 技能；都没有才报不存在。 */
  private readRaw(id: string): string {
    const modMarkdown = this.store.get(id) ? null : this.modSkills.readMarkdown(id)
    return modMarkdown ?? this.store.readRaw(id)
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
