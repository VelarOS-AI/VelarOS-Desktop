import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { isArray } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'
import type { CustomAgentMarketCatalog, CustomAgentMarketEntry } from '@velaros-ai/core/types'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { CustomAgentFileStore } from './CustomAgentFileStore'

/**
 * 远端 manifest 条目：
 * `{ agents: [{ id, name, description, version, file, sha256? }] }`
 * 由 scripts 打包生成，托管在 market base 下（与 skills 市场同源同结构）。
 */
interface RemoteAgentEntry {
  id: string
  name: string
  description: string
  version: string
  file: string
  sha256?: string
}

const DefaultMarketBase = 'https://github.com/Error-Zhang/VelarOS-Desktop/releases/latest/download'

interface CustomAgentMarketClientDependencies {
  store: CustomAgentFileStore
  marketBase?: () => string
  fetchImpl?: typeof fetch
  now?: () => number
}

/**
 * 自定义 agent 市场客户端：拉 agents-manifest.json，合成本地安装状态；
 * install(id) 下载单个 md（可选 sha256 校验）后写入 CustomAgentFileStore。
 * 与 SkillMarketClient 结构一致,只是资源名与 store 不同。
 */
class CustomAgentMarketClient {
  private readonly log = logRuntime.tag('CustomAgentMarketClient')
  private readonly store: CustomAgentFileStore
  private readonly marketBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly installStates = new Map<
    string,
    NonNullable<CustomAgentMarketEntry['install']>
  >()
  private readonly listeners = new Set<() => void>()

  constructor(dependencies: CustomAgentMarketClientDependencies) {
    this.store = dependencies.store
    this.marketBase =
      dependencies.marketBase ??
      (() => process.env.VELAROS_AGENT_MARKET_BASE?.trim() || DefaultMarketBase)
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 市场目录 = 远端 manifest × 本地安装状态（version 不同即可更新）。 */
  public async listCatalog(): Promise<CustomAgentMarketCatalog> {
    const remote = await this.fetchManifest()
    const installed = new Map(this.store.list().map((record) => [record.id, record]))

    return {
      generatedAt: this.now(),
      entries: remote.map((entry): CustomAgentMarketEntry => {
        const local = installed.get(entry.id)
        // 自定义 agent 文件当前不带 version frontmatter,已安装即视为最新,除非 manifest 明确升级。
        const installState = local ? 'installed' : 'not-installed'

        const result: CustomAgentMarketEntry = {
          id: entry.id,
          name: entry.name,
          description: entry.description,
          version: entry.version,
          installState,
        }
        const install = this.installStates.get(entry.id)
        if (install) result.install = install
        return result
      }),
    }
  }

  public async install(id: string): Promise<void> {
    this.installStates.set(id, { phase: 'installing' })
    this.notify()
    try {
      const entry = (await this.fetchManifest()).find((candidate) => candidate.id === id)
      if (!entry) {
        throw new AppError('VALIDATION', 'agent-market-entry-missing')
      }

      const content = await this.readTextResource(new URL(entry.file, this.normalizedBase()))
      if (entry.sha256) {
        const actual = createHash('sha256').update(content, 'utf8').digest('hex')
        if (actual !== entry.sha256.trim().toLowerCase()) {
          throw new AppError('VALIDATION', 'agent-checksum-mismatch')
        }
      }

      this.store.saveContent(content, { id: entry.id })
      this.installStates.delete(id)
      this.notify()
    } catch (error) {
      const reason = error instanceof AppError ? error.message : 'agent-install-failed'
      this.log.warn('自定义 agent 安装失败', { id, error })
      this.installStates.set(id, { phase: 'failed', error: reason })
      this.notify()
    }
  }

  private normalizedBase(): string {
    const base = this.marketBase()
    return base.endsWith('/') ? base : `${base}/`
  }

  private async fetchManifest(): Promise<RemoteAgentEntry[]> {
    const raw = await this.readTextResource(new URL('agents-manifest.json', this.normalizedBase()))
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new AppError('VALIDATION', 'agent-manifest-invalid')
    }

    const agents = asRecord(parsed)?.agents
    if (!isArray(agents)) {
      throw new AppError('VALIDATION', 'agent-manifest-invalid')
    }

    return agents.flatMap((item): RemoteAgentEntry[] => {
      const record = asRecord(item)
      const id = readString(record, 'id')?.trim()
      const name = readString(record, 'name')?.trim()
      const file = readString(record, 'file')?.trim()
      if (!record || !id || !name || !file) return []
      return [
        {
          id,
          name,
          description: readString(record, 'description')?.trim() ?? '',
          version: readString(record, 'version')?.trim() || '0.0.0',
          file,
          sha256: readString(record, 'sha256')?.trim(),
        },
      ]
    })
  }

  private async readTextResource(url: URL): Promise<string> {
    if (url.protocol === 'file:') {
      try {
        return await readFile(fileURLToPath(url), 'utf8')
      } catch {
        throw new AppError('VALIDATION', 'agent-market-unavailable')
      }
    }

    const response = await this.fetchImpl(url).catch(() => null)
    if (!response?.ok) {
      throw new AppError('VALIDATION', 'agent-market-unavailable')
    }
    return response.text()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('自定义 agent 市场监听器异常', { error })
      }
    }
  }
}

export { CustomAgentMarketClient, type CustomAgentMarketClientDependencies }
