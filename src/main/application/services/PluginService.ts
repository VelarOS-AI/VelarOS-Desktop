import { join } from 'node:path'

import type { DesktopPlugin, DesktopPluginManifest, PluginPermissionId } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import { createMarkItDownLocator } from '@velaros-ai/velaros/office'
import type { PluginSkillSource, SkillRegistryApi } from '@velaros-ai/velaros/skills'

import { PluginDistributionSchema, PluginLimits } from '../../domain/rules/PluginRules'
import type { PluginStore } from '../../infrastructure/storage/PluginStore'

interface PluginSource {
  getPluginManifest(): Promise<{ baseUrl: string; value: unknown }>
  fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response>
}

/** 插件安装原子发布能力、内部 Skill 和权限声明；会话选择仍由 Skill 租约持有。 */
export class PluginService {
  private readonly queue = createKeyedSerialQueue()
  private readonly listeners = new Set<() => void>()
  private readonly pending = new Map<
    string,
    { controller: AbortController; promise: Promise<void> }
  >()
  private readonly catalog: readonly DesktopPluginManifest[]
  private records: ReturnType<PluginStore['read']>
  private closed = false

  public constructor(
    private readonly store: PluginStore,
    private readonly source: PluginSource,
    private readonly skills: Pick<SkillRegistryApi, 'validate' | 'list'>
  ) {
    this.catalog = store.catalog()
    this.records = store.read()
  }

  public list(): readonly DesktopPlugin[] {
    return this.catalog.map((manifest) => {
      const installed = this.records.find((item) => item.manifest.id === manifest.id)
      return {
        ...manifest,
        installedVersion: installed?.manifest.version,
        enabled: !!installed?.enabled,
      }
    })
  }

  public skillSources(): readonly PluginSkillSource[] {
    return this.records
      .filter((item) => item.enabled)
      .flatMap((item) =>
        item.manifest.skills.map((directory) => ({
          plugin: item.manifest.id,
          generation: `${item.generation}:${item.activation}`,
          directory: join(this.store.directory(item.generation), directory),
        }))
      )
  }

  public resourceRoot(id: string): string | undefined {
    const installed = this.records.find((item) => item.manifest.id === id && item.enabled)
    return installed ? join(this.store.directory(installed.generation), 'resources') : undefined
  }

  public permissions(): ReadonlyArray<{ id: PluginPermissionId; plugin: string }> {
    return this.records
      .filter((item) => item.enabled)
      .flatMap((item) =>
        item.manifest.permissions.map((id) => ({ id, plugin: item.manifest.name }))
      )
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public install(id: string, requestId: string): Promise<void> {
    if (this.closed) return Promise.reject(new AppError('CLOSED', 'Plugin service is closed'))
    if (this.pending.has(requestId))
      return Promise.reject(new AppError('CONFLICT', 'Plugin installation is already running'))
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(PluginLimits.timeoutMs)])
    const promise = this.queue
      .run('plugins', async () => {
        signal.throwIfAborted()
        const manifest = this.catalog.find((item) => item.id === id)
        if (!manifest) throw new AppError('NOT_FOUND', 'Plugin is not in the current catalog')
        const remote = await this.source.getPluginManifest()
        signal.throwIfAborted()
        const entry = PluginDistributionSchema.parse(remote.value).plugins[id]
        const target = entry?.platforms[`${process.platform}-${process.arch}`]
        if (!target || entry?.version !== manifest.version)
          throw new AppError(
            'UNAVAILABLE',
            'This plugin version is not published for the current platform'
          )
        const response = await this.source.fetchPluginArtifact(
          { baseUrl: remote.baseUrl, file: target.file },
          signal
        )
        const prepared = await this.store.prepare(manifest, response, target, signal)
        let published = false
        try {
          const existingSkills = await this.skills.list()
          const names = new Set(
            existingSkills
              .filter((skill) => skill.plugin !== id)
              .map((skill) => skill.manifest.name)
          )
          const allowed = ['velaros:markitdown']
          for (const path of manifest.skills) {
            const skill = await this.skills.validate(join(prepared.directory, path), signal)
            if (
              names.has(skill.name) ||
              (skill.contribution.hostCapabilities ?? []).some((name) => !allowed.includes(name))
            )
              throw new AppError(
                'VALIDATION',
                'Plugin skill identity or host capability is invalid'
              )
            names.add(skill.name)
          }
          const roots = [join(prepared.directory, 'resources')]
          if (
            manifest.runtime === 'markitdown' &&
            !createMarkItDownLocator({ resourceRoots: roots }).resolve()
          )
            throw new AppError(
              'UNAVAILABLE',
              'Plugin archive does not contain the MarkItDown runtime'
            )
          signal.throwIfAborted()
          await this.publish([
            ...this.records.filter((item) => item.manifest.id !== id),
            {
              manifest,
              generation: prepared.generation,
              activation: crypto.randomUUID(),
              enabled: true,
            },
          ])
          published = true
        } finally {
          if (!published) await this.store.discard(prepared.generation)
        }
      })
      .finally(() => this.pending.delete(requestId))
    this.pending.set(requestId, { controller, promise })
    return promise
  }

  public cancel(requestId: string): void {
    this.pending.get(requestId)?.controller.abort()
  }

  public async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.queue.run('plugins', async () => {
      if (!this.records.some((item) => item.manifest.id === id))
        throw new AppError('NOT_FOUND', 'Plugin is not installed')
      await this.publish(
        this.records.map((item) =>
          item.manifest.id === id ? { ...item, enabled, activation: crypto.randomUUID() } : item
        )
      )
    })
  }

  public async remove(id: string): Promise<void> {
    await this.queue.run('plugins', () =>
      this.publish(this.records.filter((item) => item.manifest.id !== id))
    )
  }

  public async dispose(): Promise<void> {
    this.closed = true
    for (const { controller } of this.pending.values()) controller.abort()
    await Promise.allSettled([...this.pending.values()].map((item) => item.promise))
    this.listeners.clear()
  }

  private async publish(records: ReturnType<PluginStore['read']>): Promise<void> {
    if (this.closed) throw new AppError('CLOSED', 'Plugin service is closed')
    await this.store.write(records)
    this.records = records
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        Log.tag('PluginService').warn('插件变更通知失败', error)
      }
    }
  }
}
