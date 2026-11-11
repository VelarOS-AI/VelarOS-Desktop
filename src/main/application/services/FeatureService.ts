import { join, resolve } from 'node:path'

import type {
  DesktopFeature,
  FeatureDefinition,
  FeatureInstallRequest,
  FeatureSelection,
} from '@velaros/ipc'

import type { FeatureHost } from '@velaros-ai/capabilities/features'
import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import type {
  SkillEnvironmentLease,
  SkillRegistryApi,
  SkillSessionApi,
} from '@velaros-ai/capabilities/skills'
import type { SkillInstallRequest, SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { PluginDistributionSchema, PluginLimits } from '../../domain/rules/PluginRules'
import type { FeatureImport } from '../../infrastructure/storage/FeatureImport'
import type { FeatureStore } from '../../infrastructure/storage/FeatureStore'
import type { PluginStore } from '../../infrastructure/storage/PluginStore'

interface FeatureDistributionSource {
  getPluginManifest(): Promise<{ baseUrl: string; value: unknown }>
  fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response>
}

interface FeatureCatalogSnapshot {
  readonly request: number
  readonly records: readonly SkillRecord[]
  readonly features: readonly DesktopFeature[]
}

/** 唯一产品能力库；底层安装索引与租约继续由已验证的 npm 环境所有者持有。 */
export class FeatureService {
  private readonly queue = createKeyedSerialQueue()
  private readonly listeners = new Set<() => void>()
  private readonly pending = new Map<string, AbortController>()
  private readonly mutations = new Set<Promise<unknown>>()
  private readonly definitions = new Map<string, FeatureDefinition>()
  private currentCatalog: FeatureCatalogSnapshot = { request: 0, records: [], features: [] }
  private catalogRequest = 0
  private disposed = false

  public constructor(
    private readonly registry: SkillRegistryApi,
    private readonly store: FeatureStore,
    private readonly importer: FeatureImport,
    private readonly archives: PluginStore,
    private readonly distribution: FeatureDistributionSource
  ) {}

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public async initialize(): Promise<void> {
    await this.readCatalog()
  }

  public async catalog(): Promise<readonly DesktopFeature[]> {
    return structuredClone((await this.readCatalog()).features)
  }

  /** 查询只组装自己的安装与授权快照；迟到结果不能替换较新的同步资源视图。 */
  private async readCatalog(): Promise<FeatureCatalogSnapshot> {
    const request = ++this.catalogRequest
    const records = await this.registry.list()
    for (const record of records)
      if (!this.definitions.has(record.generation))
        this.definitions.set(record.generation, await this.store.definition(record))
    const state = await this.store.read()
    const installed = records.map((record): DesktopFeature => ({
      ...this.definitions.get(record.generation)!,
      generation: this.store.generation(record, state),
      installed: true,
      enabled: state.features[record.manifest.name]?.enabled ?? true,
      builtin: !!record.builtin,
      grants: [
        ...record.manifest.contribution.capabilities.map((item) => item.module),
        ...(record.manifest.contribution.hostCapabilities ?? []),
        ...(record.manifest.contribution.sdkCapabilities ?? []),
      ],
    }))
    for (const item of this.archives.catalog()) {
      const existing = installed.find((feature) => feature.distributionId === item.id)
      if (existing) {
        installed[installed.indexOf(existing)] = { ...existing, availableVersion: item.version }
        continue
      }
      installed.push({
        schemaVersion: 1,
        id: `@velaros-ai/skill-${item.id}`,
        name: item.name,
        description: item.description,
        version: item.version,
        prompt: '',
        implicit: true,
        source: 'native',
        diagnostics: [],
        toolDependencies: [],
        generation: null,
        installed: false,
        enabled: false,
        builtin: false,
        grants: [],
        distributionId: item.id,
        permissions: item.permissions,
      })
    }
    const snapshot = { request, records, features: installed }
    if (request > this.currentCatalog.request) this.currentCatalog = snapshot
    return snapshot
  }

  public async validate(path: string, signal: AbortSignal): Promise<FeatureDefinition> {
    const prepared = await this.importer.prepare(path, signal)
    try {
      await this.registry.validate(prepared.directory, signal)
      return prepared.definition
    } finally {
      await prepared.release()
    }
  }

  private async installSource(
    request: SkillInstallRequest,
    signal: AbortSignal
  ): Promise<SkillRecord> {
    const prepared = await this.importer.prepare(request.directory, signal)
    try {
      const definition = prepared.definition
      if (
        definition.distributionId === 'markitdown' &&
        !createMarkItDownLocator({
          resourceRoots: [join(prepared.directory, 'resources')],
        }).resolve()
      )
        throw new AppError('UNAVAILABLE', 'Feature archive is missing its MarkItDown runtime')
      const record = await this.registry.install(
        { ...request, directory: prepared.directory },
        signal
      )
      this.definitions.set(record.generation, definition)
      await this.catalog()
      this.changed()
      return record
    } finally {
      await prepared.release()
    }
  }

  public async install(request: FeatureInstallRequest): Promise<void> {
    if (this.disposed) throw new AppError('CLOSED', 'Feature service is closed')
    if (this.pending.has(request.requestId))
      throw new AppError('CONFLICT', 'Feature installation is already running')
    const controller = new AbortController()
    const timers = new TimerScope({ name: 'FeatureInstall' })
    timers.after(
      PluginLimits.timeoutMs,
      () => controller.abort(new AppError('TIMEOUT', 'Feature installation timed out')),
      { unref: true }
    )
    this.pending.set(request.requestId, controller)
    try {
      await this.mutate(async () => {
        await this.initialize()
        if (request.path)
          await this.installSource(
            { directory: request.path, allowDependencyScripts: request.allowDependencyScripts },
            controller.signal
          )
        else if (request.distributionId)
          await this.installDistribution(
            request.distributionId,
            controller.signal,
            request.allowDependencyScripts
          )
        else
          throw new AppError(
            'VALIDATION',
            'Feature installation needs a local path or distribution identity'
          )
        await this.registry.collect()
      })
    } finally {
      this.pending.delete(request.requestId)
      timers.dispose()
    }
  }

  /** 关闭先封闭变更准入，再等待全部已受理的安装、启停和卸载完成。 */
  private async mutate<T>(operation: () => Promise<T>): Promise<T> {
    if (this.disposed) throw new AppError('CLOSED', 'Feature service is closed')
    const pending = Promise.resolve().then(operation)
    this.mutations.add(pending)
    try {
      return await pending
    } finally {
      this.mutations.delete(pending)
    }
  }

  private async installDistribution(
    id: string,
    signal: AbortSignal,
    allowDependencyScripts?: boolean
  ): Promise<void> {
    const manifest = this.archives.catalog().find((item) => item.id === id)
    if (!manifest) throw new AppError('NOT_FOUND', 'Feature is not in the distribution catalog')
    const remote = await this.distribution.getPluginManifest()
    const entry = PluginDistributionSchema.parse(remote.value).plugins[id]
    const target = entry?.platforms[`${process.platform}-${process.arch}`]
    if (!target || entry.version !== manifest.version)
      throw new AppError('UNAVAILABLE', 'Feature version is not published for this platform')
    const response = await this.distribution.fetchPluginArtifact(
      { baseUrl: remote.baseUrl, file: target.file },
      signal
    )
    const prepared = await this.archives.prepare(manifest, response, target, signal)
    try {
      await this.installSource({ directory: prepared.directory, allowDependencyScripts }, signal)
    } finally {
      await this.archives.discard(prepared.generation)
    }
  }

  public cancel(requestId: string): void {
    this.pending.get(requestId)?.abort()
  }

  public setEnabled(id: string, enabled: boolean): Promise<void> {
    return this.mutate(() =>
      this.queue.run('state', async () => {
        const feature = (await this.catalog()).find((item) => item.id === id && item.installed)
        if (!feature) throw new AppError('NOT_FOUND', 'Feature is not installed')
        await this.store.setEnabled(id, enabled)
        await this.catalog()
        this.changed()
      })
    )
  }

  public remove(id: string): Promise<void> {
    return this.mutate(async () => {
      await this.initialize()
      await this.registry.remove(id)
      await this.catalog()
      this.changed()
      await this.registry.collect()
    })
  }

  public resourceRoot(id: string): Nullable<string> {
    const snapshot = this.currentCatalog
    const feature = snapshot.features.find((item) => item.enabled && item.distributionId === id)
    const record = snapshot.records.find((item) => item.manifest.name === feature?.id)
    return record ? join(record.directory, 'resources') : null
  }

  public permissions(): ReadonlyArray<{
    id: 'screen-recording' | 'accessibility'
    plugin: string
  }> {
    return this.currentCatalog.features
      .filter((item) => item.enabled)
      .flatMap((item) =>
        (item.permissions ?? [])
          .filter(
            (id): id is 'screen-recording' | 'accessibility' =>
              id === 'screen-recording' || id === 'accessibility'
          )
          .map((id) => ({ id, plugin: item.name }))
      )
  }

  public async collect(): Promise<void> {
    await this.initialize()
    await this.archives.collect()
    await this.registry.collect()
  }

  /** 默认引用只影响上下文；发现与按需加载使用全部已安装的可用能力。 */
  public runtime(): Pick<SkillRegistryApi, 'list' | 'acquire' | 'assertGranted' | 'collect'> {
    const available = async (): Promise<
      ReadonlyArray<{ record: SkillRecord; feature: DesktopFeature }>
    > => {
      const snapshot = await this.readCatalog()
      return snapshot.records
        .map((record) => ({
          record,
          feature: snapshot.features.find((item) => item.id === record.manifest.name)!,
        }))
        .filter(({ feature }) => feature.enabled)
    }
    return {
      list: async () =>
        (await available()).map(({ record, feature }) => ({
          ...record,
          generation: feature.generation!,
        })),
      collect: () => this.registry.collect(),
      assertGranted: async (id, generation, module) => {
        const current = (await available()).find(
          ({ feature }) => feature.id === id && feature.generation === generation
        )
        if (!current) throw new AppError('PERMISSION', 'Feature activation is no longer authorized')
        await this.registry.assertGranted(id, current.record.generation, module)
      },
      acquire: async (selection = []): Promise<SkillEnvironmentLease> => {
        const snapshot = await available()
        const physical = selection.map((item) => {
          const current = snapshot.find(
            ({ feature }) => feature.id === item.name && feature.generation === item.generation
          )
          if (!current)
            throw new AppError(
              'CONFLICT',
              'Feature changed or is disabled; select the current version again'
            )
          return {
            ...item,
            generation: current.record.generation,
          }
        })
        const lease = await this.registry.acquire(physical)
        return {
          ...lease,
          skills: lease.skills.map((record) => ({
            ...record,
            generation: selection.find((item) => item.name === record.manifest.name)!.generation,
          })),
        }
      },
    }
  }

  public host(
    cwd: string,
    session: SkillSessionApi,
    selection: readonly FeatureSelection[] = []
  ): FeatureHost {
    return {
      selection,
      list: () => this.catalog(),
      load: async ({ id }, signal) => {
        const record = await session.activate(id, signal)
        const feature = (await this.catalog()).find(
          (item) => item.id === id && item.generation === record.generation
        )
        if (!feature?.enabled)
          throw new AppError('PERMISSION', 'Feature is unavailable in this run')
        return {
          feature,
          directory: record.directory,
          instructions: await this.importer.readInstructions(
            record.directory,
            record.manifest.contribution.instructions
          ),
        }
      },
      validate: ({ path }, signal) => this.validate(resolve(cwd, path), signal),
      install: (input, signal) =>
        this.mutate(async () => {
          const record = await this.installSource(
            {
              directory: resolve(cwd, input.path),
              allowDependencyScripts: input.allowDependencyScripts,
            },
            signal
          )
          return (await this.catalog()).find((item) => item.id === record.manifest.name)!
        }),
      remove: async ({ id }, signal) => {
        signal.throwIfAborted()
        await this.remove(id)
      },
    }
  }

  public async instructions(selected: readonly FeatureSelection[]): Promise<string> {
    if (!selected.length)
      return '产品能力统一通过 velaros:features 的 list/load 查询；内部 Skill 是按需操作知识。'
    const snapshot = await this.readCatalog()
    const entries = await Promise.all(
      selected.map(async (selection) => {
        const feature = snapshot.features.find(
          (item) =>
            item.id === selection.id && item.generation === selection.generation && item.enabled
        )
        if (!feature)
          throw new AppError('CONFLICT', 'Selected Feature is unavailable or has changed')
        const record = snapshot.records.find((item) => item.manifest.name === feature.id)!
        const instructions = await this.importer.readInstructions(
          record.directory,
          record.manifest.contribution.instructions
        )
        return `${feature.name} (${feature.id})：能力资源目录 ${JSON.stringify(record.directory)}；完整资源通过 velaros:features.load({id:${JSON.stringify(feature.id)}}) 读取。\n${instructions ?? ''}`
      })
    )
    return `当前人员配置引用以下工具扩展；扩展提供技术合同，不决定本次任务目标或人员职责：\n${entries.join('\n')}`
  }

  private changed(): void {
    for (const listener of this.listeners)
      try {
        listener()
      } catch (error) {
        Log.tag('FeatureService').warn('Feature 变更已保存，界面通知失败', error)
      }
  }

  public async dispose(): Promise<void> {
    this.disposed = true
    for (const controller of this.pending.values()) controller.abort()
    await Promise.allSettled([...this.mutations])
    this.listeners.clear()
  }
}
