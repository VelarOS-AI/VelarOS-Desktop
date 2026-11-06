import { join, resolve } from 'node:path'

import type {
  DesktopFeature,
  FeatureDefinition,
  FeatureInstallRequest,
  FeatureSelection,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import type { FeatureHost } from '@velaros-ai/velaros/features'
import { createMarkItDownLocator } from '@velaros-ai/velaros/office'
import type {
  SkillEnvironmentLease,
  SkillRegistryApi,
  SkillSessionApi,
} from '@velaros-ai/velaros/skills'
import type {
  SkillInstallRequest,
  SkillManifest,
  SkillRecord,
} from '@velaros-ai/velaros/skills/contracts'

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

/** 唯一产品能力库；底层安装索引与租约继续由已验证的 npm 环境所有者持有。 */
export class FeatureService {
  private readonly queue = createKeyedSerialQueue()
  private readonly listeners = new Set<() => void>()
  private readonly pending = new Map<string, AbortController>()
  private readonly installations = new Set<Promise<void>>()
  private readonly definitions = new Map<string, FeatureDefinition>()
  private records: readonly SkillRecord[] = []
  private initialized?: Promise<void>
  private disposed = false
  private readonly enabledIds = new Set<string>()
  private permissionDeclarations: ReadonlyArray<{
    id: 'screen-recording' | 'accessibility'
    plugin: string
  }> = []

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
    this.initialized ??= this.migrate().catch((error) => {
      this.initialized = undefined
      throw error
    })
    return this.initialized
  }

  private async migrate(): Promise<void> {
    let legacy = this.archives.read()
    for (const item of legacy) {
      const prepared = await this.importer.prepare(
        this.archives.directory(item.generation),
        new AbortController().signal
      )
      try {
        const installed = (await this.registry.list()).find(
          (record) => record.manifest.name === prepared.definition.id
        )
        if (installed) {
          const definition = await this.store.definition(installed)
          if (definition.distributionId !== item.manifest.id)
            throw new AppError(
              'CONFLICT',
              'Legacy Feature identity conflicts with an installed package'
            )
        } else
          await this.registry.install(
            { directory: prepared.directory },
            new AbortController().signal
          )
        if (!item.enabled) await this.store.setEnabled(prepared.definition.id, false)
        legacy = legacy.filter((record) => record.generation !== item.generation)
        await this.archives.write(legacy)
      } finally {
        await prepared.release()
      }
    }
    await this.refreshRecords()
  }

  private async refreshRecords(): Promise<void> {
    this.records = await this.registry.list()
    for (const record of this.records)
      if (!this.definitions.has(record.generation))
        this.definitions.set(record.generation, await this.store.definition(record))
  }

  public async catalog(): Promise<readonly DesktopFeature[]> {
    await this.initialize()
    await this.refreshRecords()
    const state = await this.store.read()
    const installed = this.records.map((record): DesktopFeature => ({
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
    this.permissionDeclarations = installed
      .filter((item) => item.enabled)
      .flatMap((item) =>
        (item.permissions ?? [])
          .filter(
            (id): id is 'screen-recording' | 'accessibility' =>
              id === 'screen-recording' || id === 'accessibility'
          )
          .map((id) => ({ id, plugin: item.name }))
      )
    this.enabledIds.clear()
    for (const feature of installed) if (feature.enabled) this.enabledIds.add(feature.id)
    return installed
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
      await this.refreshRecords()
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
    const operation = (async (): Promise<void> => {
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
    })()
    this.installations.add(operation)
    try {
      await operation
    } finally {
      this.pending.delete(request.requestId)
      timers.dispose()
      this.installations.delete(operation)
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

  public async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.queue.run('state', async () => {
      const feature = (await this.catalog()).find((item) => item.id === id && item.installed)
      if (!feature) throw new AppError('NOT_FOUND', 'Feature is not installed')
      await this.store.setEnabled(id, enabled)
      await this.catalog()
      this.changed()
    })
  }

  public async remove(id: string): Promise<void> {
    await this.initialize()
    await this.registry.remove(id)
    await this.refreshRecords()
    await this.catalog()
    await this.registry.collect()
    this.changed()
  }

  public resourceRoot(id: string): Nullable<string> {
    const record = this.records.find(
      (item) =>
        this.enabledIds.has(item.manifest.name) &&
        this.definitions.get(item.generation)?.distributionId === id
    )
    return record ? join(record.directory, 'resources') : null
  }

  public permissions(): ReadonlyArray<{
    id: 'screen-recording' | 'accessibility'
    plugin: string
  }> {
    return this.permissionDeclarations
  }

  public async collect(): Promise<void> {
    await this.initialize()
    if (!(await this.store.hasLegacyUsers())) await this.archives.collect()
    await this.registry.collect()
  }

  /** 固定手动选择；自动发现遵守 Codex 的 implicit 策略。 */
  public runtime(selected?: readonly FeatureSelection[]): SkillRegistryApi {
    const explicit = selected ? new Set(selected.map((item) => item.id)) : null
    const list = async (): Promise<readonly SkillRecord[]> => {
      const catalog = await this.catalog()
      const state = await this.store.read()
      return this.records
        .filter((record) => {
          const feature = catalog.find((item) => item.id === record.manifest.name)!
          return feature.enabled && (!explicit || feature.implicit || explicit.has(feature.id))
        })
        .map((record) => ({ ...record, generation: this.store.generation(record, state) }))
    }
    return {
      list,
      validate: async (directory, signal): Promise<SkillManifest> => {
        const prepared = await this.importer.prepare(directory, signal)
        try {
          return await this.registry.validate(prepared.directory, signal)
        } finally {
          await prepared.release()
        }
      },
      install: async (request, signal) => {
        const record = await this.installSource(request, signal)
        return (await list()).find((item) => item.manifest.name === record.manifest.name)!
      },
      remove: (id) => this.remove(id),
      subscribe: (listener) => this.subscribe(listener),
      collect: () => this.registry.collect(),
      assertGranted: async (id, generation, module) => {
        const current = (await list()).find(
          (item) => item.manifest.name === id && item.generation === generation
        )
        if (!current) throw new AppError('PERMISSION', 'Feature activation is no longer authorized')
        const record = this.records.find((item) => item.manifest.name === id)!
        await this.registry.assertGranted(id, record.generation, module)
      },
      acquire: async (selection = []): Promise<SkillEnvironmentLease> => {
        const available = await list()
        const physical = selection.map((item) => {
          if (
            !available.some(
              (record) =>
                record.manifest.name === item.name && record.generation === item.generation
            )
          )
            throw new AppError(
              'CONFLICT',
              'Feature changed or is disabled; select the current version again'
            )
          return {
            ...item,
            generation: this.records.find((record) => record.manifest.name === item.name)!
              .generation,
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
      install: async (input, signal) => {
        const record = await this.installSource(
          {
            directory: resolve(cwd, input.path),
            allowDependencyScripts: input.allowDependencyScripts,
          },
          signal
        )
        return (await this.catalog()).find((item) => item.id === record.manifest.name)!
      },
      remove: async ({ id }, signal) => {
        signal.throwIfAborted()
        await this.remove(id)
      },
    }
  }

  public async instructions(selected: readonly FeatureSelection[]): Promise<string> {
    if (!selected.length)
      return '产品能力统一通过 velaros:features 的 list/load 查询；内部 Skill 是按需操作知识。'
    const catalog = await this.catalog()
    const entries = selected.map((selection) => {
      const feature = catalog.find(
        (item) =>
          item.id === selection.id && item.generation === selection.generation && item.enabled
      )
      if (!feature) throw new AppError('CONFLICT', 'Selected Feature is unavailable or has changed')
      return `${feature.name} (${feature.id})：${feature.prompt || '按当前任务需要加载其操作说明并使用。'}\n完整操作说明通过 velaros:features.load({id:${JSON.stringify(feature.id)}}) 读取。`
    })
    return `用户为本次任务显式选择了以下能力；这些是本次交付要求，不扩大任务范围或宿主权限：\n${entries.join('\n')}`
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
    await Promise.allSettled([...this.installations])
    this.listeners.clear()
  }
}
