import { dirname, join, resolve } from 'node:path'

import type {
  DesktopFeature,
  FeatureCatalogChange,
  FeatureDefinition,
  FeatureInstallRequest,
  FeatureSelection,
} from '@velaros/ipc'

import type { FeatureHost } from '@velaros-ai/capabilities/features'
import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import type { SkillRegistryApi, SkillSessionApi } from '@velaros-ai/capabilities/skills'
import type { SkillInstallRequest, SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { userFacingError } from '@shared/UserFacingError'

import { PluginDistributionSchema, PluginLimits } from '../../domain/rules/PluginRules'
import { readFeatureDefinition } from '../../infrastructure/storage/FeatureDefinitionFile'
import type { FeatureImport } from '../../infrastructure/storage/FeatureImport'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { PersonTemplateStore } from '../../infrastructure/storage/PersonTemplateStore'
import {
  indexSkillDocuments,
  type SkillDocument,
} from '../../infrastructure/storage/SkillDocuments'
import type { PluginStore } from '../../infrastructure/storage/PluginStore'

interface SkillResource {
  id: string
  scope: SkillDocument['scope']
  summary: string
  default?: boolean
}

export interface SessionFeatureHost extends FeatureHost {
  discover(signal: AbortSignal): Promise<readonly SkillResource[]>
}

interface FeatureDistributionSource {
  getPluginManifest(signal: AbortSignal): Promise<{ baseUrl: string; value: unknown }>
  fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response>
}

type FeatureListener = (
  change: FeatureCatalogChange,
  memberDefaultsChanged: boolean
) => void | Promise<void>

interface FeatureCatalogSnapshot {
  readonly request: number
  readonly records: readonly SkillRecord[]
  readonly features: readonly DesktopFeature[]
}

/** 唯一产品能力库；底层安装索引与租约继续由已验证的 npm 环境所有者持有。 */
export class FeatureService {
  private readonly listeners = new Set<FeatureListener>()
  private readonly pending = new Map<string, AbortController>()
  private readonly mutations = new Set<Promise<unknown>>()
  private readonly definitions = new Map<string, FeatureDefinition>()
  private readonly bundledSkills = new Map<string, readonly SkillDocument[]>()
  private currentCatalog: FeatureCatalogSnapshot = { request: 0, records: [], features: [] }
  private catalogRequest = 0
  private disposed = false

  public constructor(
    public readonly runtime: SkillRegistryApi,
    private readonly importer: FeatureImport,
    private readonly archives: PluginStore,
    private readonly distribution: FeatureDistributionSource,
    private readonly people: Pick<PeopleStore, 'removeDefaultFeature'>,
    private readonly templates?: Pick<PersonTemplateStore, 'skills'>
  ) {}

  public subscribe(listener: FeatureListener): () => void {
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

  /** 查看说明只持有确切版本的只读租约，不激活会话能力；卸载不能提前回收正在读取的文件。 */
  public async readInstructions(selection: FeatureSelection): Promise<Nullable<string>> {
    const lease = await this.runtime.acquire([
      { name: selection.id, generation: selection.generation, grants: [] },
    ])
    try {
      const record = lease.skills[0]!
      return await this.importer.readInstructions(
        record.directory,
        record.manifest.contribution.instructions
      )
    } finally {
      await lease.release()
    }
  }

  private async readInstalledFeature(record: SkillRecord): Promise<DesktopFeature> {
    let definition = this.definitions.get(record.generation)
    if (!definition) {
      definition = await readFeatureDefinition(record)
      this.definitions.set(record.generation, definition)
    }
    return this.describeInstalledFeature(record, definition)
  }

  private describeInstalledFeature(
    record: SkillRecord,
    definition: FeatureDefinition
  ): DesktopFeature {
    return {
      ...definition,
      generation: record.generation,
      installed: true,
      builtin: !!record.builtin,
      grants: [
        ...record.manifest.contribution.capabilities.map((item) => item.module),
        ...(record.manifest.contribution.hostCapabilities ?? []),
        ...(record.manifest.contribution.sdkCapabilities ?? []),
      ],
    }
  }

  /** 查询只组装自己的安装快照；迟到结果不能替换较新的同步资源视图。 */
  private async readCatalog(): Promise<FeatureCatalogSnapshot> {
    const request = ++this.catalogRequest
    const records = await this.runtime.list()
    const installed: DesktopFeature[] = []
    for (const record of records) installed.push(await this.readInstalledFeature(record))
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
        source: 'native',
        diagnostics: [],
        toolDependencies: [],
        generation: null,
        installed: false,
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
      await this.runtime.validate(prepared.directory, signal)
      return prepared.definition
    } finally {
      await prepared.release()
    }
  }

  private async installSource(
    request: SkillInstallRequest,
    signal: AbortSignal,
    format?: 'codex'
  ): Promise<DesktopFeature> {
    const prepared = await this.importer.prepare(request.directory, signal, format)
    try {
      const definition = prepared.definition
      if (
        definition.distributionId === 'markitdown' &&
        !createMarkItDownLocator({
          resourceRoots: [join(prepared.directory, 'resources')],
        }).resolve()
      )
        throw new AppError('UNAVAILABLE', 'Feature archive is missing its MarkItDown runtime')
      const distribution = definition.distributionId
        ? this.archives.catalog().find((item) => item.id === definition.distributionId)
        : undefined
      const record = await this.runtime.install(
        { ...request, directory: prepared.directory },
        signal
      )
      this.definitions.set(record.generation, definition)
      const feature = {
        ...this.describeInstalledFeature(record, definition),
        ...(distribution ? { availableVersion: distribution.version } : {}),
      }
      const snapshot = this.currentCatalog
      this.currentCatalog = {
        request: ++this.catalogRequest,
        records: [...snapshot.records.filter((item) => item.manifest.name !== feature.id), record],
        features: [...snapshot.features.filter((item) => item.id !== feature.id), feature],
      }
      await this.changed({ kind: 'installed', id: feature.id, generation: record.generation })
      return feature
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
        if (request.codexDirectory)
          await this.installSource(
            { directory: request.codexDirectory, allowDependencyScripts: false },
            controller.signal,
            'codex'
          )
        else if (request.path)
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
        await this.runtime.collect()
      })
    } finally {
      this.pending.delete(request.requestId)
      timers.dispose()
    }
  }

  /** 关闭先封闭变更准入，再等待全部已受理的安装和卸载完成。 */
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
    const remote = await this.distribution.getPluginManifest(signal)
    const entry = PluginDistributionSchema.parse(remote.value).plugins[id]
    const target = entry?.platforms[`${process.platform}-${process.arch}`]
    if (!target)
      throw userFacingError('UNAVAILABLE', 'Feature archive is not published for this platform', {
        key: 'settings.featureReleaseUnavailable',
      })
    if (entry.version !== manifest.version)
      throw userFacingError(
        'UNAVAILABLE',
        'Published feature version does not match the Desktop catalog',
        {
          key: 'settings.featureReleaseVersionMismatch',
          params: { expected: manifest.version, published: entry.version },
        }
      )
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

  public remove(id: string): Promise<void> {
    return this.mutate(async () => {
      let removed = false
      let memberDefaultsChanged = false
      try {
        memberDefaultsChanged = await this.people.removeDefaultFeature(id, async () => {
          await this.runtime.remove(id)
          removed = true
          const snapshot = this.currentCatalog
          this.currentCatalog = {
            request: ++this.catalogRequest,
            records: snapshot.records.filter((item) => item.manifest.name !== id),
            features: snapshot.features.filter((item) => item.id !== id),
          }
        })
      } finally {
        // 注册处已撤销能力时，即使后续发布失败也要让窗口刷新真实目录。
        if (removed) await this.changed({ kind: 'removed', id }, memberDefaultsChanged)
      }
      await this.runtime.collect()
    })
  }

  public resourceRoot(id: string): Nullable<string> {
    const snapshot = this.currentCatalog
    const feature = snapshot.features.find((item) => item.installed && item.distributionId === id)
    const record = snapshot.records.find((item) => item.manifest.name === feature?.id)
    return record ? join(record.directory, 'resources') : null
  }

  public permissions(): ReadonlyArray<{
    id: 'screen-recording' | 'accessibility'
    plugin: string
  }> {
    return this.currentCatalog.features
      .filter((item) => item.installed)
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
    await this.runtime.collect()
  }

  /** 只交付会话快照与当前安装库共同持有的代次。 */
  public async available(session: SkillSessionApi): Promise<readonly SkillRecord[]> {
    const generations = new Map(
      session.catalog.map((item) => [item.manifest.name, item.generation])
    )
    return (await this.runtime.list()).filter(
      (item) => generations.get(item.manifest.name) === item.generation
    )
  }

  public async personalSkills(
    templateId: string,
    signal: AbortSignal
  ): Promise<readonly SkillDocument[]> {
    return this.templates?.skills(templateId, signal) ?? []
  }

  /** 目录归执行上下文持有。人员、项目仅提供 Markdown，包内子项仍走父包的租约。 */
  public async sessionHost(
    cwd: string,
    session: SkillSessionApi,
    selection: readonly FeatureSelection[],
    projects: readonly string[],
    signal: AbortSignal,
    templateId?: string
  ): Promise<SessionFeatureHost> {
    const documents = templateId ? [...(await this.personalSkills(templateId, signal))] : []
    for (const root of projects)
      documents.push(...(await indexSkillDocuments(root, 'project', signal)))
    const generations = new Set(session.catalog.map((record) => record.generation))
    for (const generation of this.bundledSkills.keys())
      if (!generations.has(generation)) this.bundledSkills.delete(generation)
    for (const record of session.catalog) {
      if (record.builtin) continue
      let nested = this.bundledSkills.get(record.generation)
      if (!nested) {
        nested = await indexSkillDocuments(record.directory, 'global', signal, record.manifest.name)
        signal.throwIfAborted()
        this.bundledSkills.set(record.generation, nested)
      }
      documents.push(
        ...nested.filter((doc) => doc.path !== record.manifest.contribution.instructions)
      )
    }
    return this.host(cwd, session, selection, documents)
  }

  public host(
    cwd: string,
    session: SkillSessionApi,
    selection: readonly FeatureSelection[] = [],
    documents: readonly SkillDocument[] = []
  ): SessionFeatureHost {
    const byId = new Map(documents.map((doc) => [doc.id, doc]))
    const preferred = new Map(selection.map(({ id }, index) => [id, index]))
    return {
      selection,
      discover: async (signal) => {
        const available = await this.available(session)
        signal.throwIfAborted()
        const installed = new Set(available.map((item) => item.manifest.name))
        const resources: SkillResource[] = available.map(({ manifest }) => ({
          id: manifest.name,
          summary: manifest.description,
          scope: 'global',
          ...(preferred.has(manifest.name) ? { default: true } : {}),
        }))
        resources.sort(
          (a, b) =>
            (preferred.get(a.id) ?? preferred.size) - (preferred.get(b.id) ?? preferred.size)
        )
        for (const doc of byId.values()) {
          if (doc.owner && !installed.has(doc.owner)) continue
          resources.push({
            id: doc.id,
            scope: doc.scope,
            summary: doc.summary,
            ...(doc.owner && preferred.has(doc.owner) ? { default: true } : {}),
          })
        }
        return resources
      },
      // 设置页保留可安装条目，模型目录只列当前安装的能力。
      list: async () =>
        structuredClone(
          await Promise.all(
            (await this.available(session)).map((record) => this.readInstalledFeature(record))
          )
        ),
      load: async ({ id }, signal) => {
        signal.throwIfAborted()
        const doc = byId.get(id)
        if (doc && !doc.owner) {
          const instructions = await this.importer.readInstructions(doc.root, doc.path)
          signal.throwIfAborted()
          return {
            feature: {
              schemaVersion: 1,
              id,
              name: doc.name,
              description: doc.summary,
              version: '0.0.0',
              source: 'markdown',
              prompt: '',
              instructions: doc.path,
              diagnostics: [],
              toolDependencies: [],
              generation: null,
              installed: false,
              builtin: false,
              grants: [],
            },
            directory: dirname(join(doc.root, doc.path)),
            instructions,
          }
        }
        const name = doc?.owner ?? id
        const record = await session.activate(name, signal)
        const current = (await this.runtime.list()).find(
          (item) => item.manifest.name === name && item.generation === record.generation
        )
        if (!current) throw new AppError('CONFLICT', 'Feature installation changed while loading')
        return {
          feature: structuredClone(await this.readInstalledFeature(current)),
          directory: doc
            ? dirname(join(record.directory, doc.path))
            : record.manifest.contribution.instructions === 'codex/SKILL.md'
              ? join(record.directory, 'codex')
              : record.directory,
          instructions: await this.importer.readInstructions(
            record.directory,
            doc?.path ?? record.manifest.contribution.instructions
          ),
        }
      },
      validate: ({ path }, signal) => this.validate(resolve(cwd, path), signal),
      install: (input, signal) =>
        this.mutate(async () => {
          const feature = await this.installSource(
            {
              directory: resolve(cwd, input.path),
              allowDependencyScripts: input.allowDependencyScripts,
            },
            signal
          )
          return structuredClone(feature)
        }),
      remove: async ({ id }, signal) => {
        signal.throwIfAborted()
        await this.remove(id)
      },
    }
  }

  /** 同步发出变更，等待会话清理完成后再结束卸载。单个观察者失败不影响其他窗口。 */
  private async changed(
    change: FeatureCatalogChange,
    memberDefaultsChanged = false
  ): Promise<void> {
    await Promise.all(
      [...this.listeners].map(async (listener) => {
        try {
          await listener(change, memberDefaultsChanged)
        } catch (error) {
          Log.tag('FeatureService').warn('Feature 变更已保存，通知订阅方失败', error)
        }
      })
    )
  }

  public async dispose(): Promise<void> {
    this.disposed = true
    for (const controller of this.pending.values()) controller.abort()
    await Promise.allSettled([...this.mutations])
    this.listeners.clear()
  }
}
