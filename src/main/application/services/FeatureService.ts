import { EnvironmentManager, environmentTools } from '@velaros-ai/host-runtime/EnvironmentManager'
import { dirname, join, resolve } from 'node:path'

import type {
  DesktopFeature,
  FeatureCatalogChange,
  FeatureDefinition,
  FeatureExportSelection,
  FeatureInstallRequest,
  FeatureSelection,
} from '@velaros/ipc'

import { featureManifestSdk, type FeatureManifestV2 } from '@velaros/ipc/feature-contract'
import {
  DesktopHostApi,
  type InstalledFeatureDefinition,
} from '../../infrastructure/storage/AuthorFeatureManifest'
import type { FeatureHost } from '@velaros-ai/capabilities/features'
import type { SkillRegistryApi, SkillSessionApi } from '@velaros-ai/capabilities/skills'
import type { SkillInstallRequest, SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  enabledFeatureIds,
  manifestForHostFeature,
  availableContributions,
} from '../../domain/rules/FeatureDependencies'
import {
  ScheduledTaskCapability,
  ScheduledTaskFeatureId,
} from '../../domain/rules/ScheduledTaskCapability'
import { userFacingError } from '@shared/UserFacingError'
import { commonToolId, commonTools, toolCommand } from '../../domain/rules/CommonTools'
import { BuiltinDesktopFeatures } from '../../domain/rules/BuiltinDesktopFeatures'
import { PluginLimits } from '../../domain/rules/PluginRules'
import type { FeatureActivationPreferences } from '../../infrastructure/storage/FeatureActivationPreferences'
import { readFeatureViewAsset } from '../../infrastructure/storage/FeatureViewAssets'
import { modelFeatureDefinition, modelFeatureSummary } from '../../domain/rules/ModelFeature'
import { readFeatureDefinition } from '../../infrastructure/storage/FeatureDefinitionFile'
import { writeFeatureArchive } from '../../infrastructure/storage/FeatureExport'
import { readFeatureOrigin } from '../../infrastructure/storage/FeatureOrigin'
import { verifyOfficialResources } from '../../infrastructure/storage/OfficialFeatureResources'
import type { FeatureImport } from '../../infrastructure/storage/FeatureImport'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { PersonTemplateStore } from '../../infrastructure/storage/PersonTemplateStore'
import {
  indexSkillDocuments,
  type SkillDocument,
} from '../../infrastructure/storage/SkillDocuments'
import type { PluginStore } from '../../infrastructure/storage/PluginStore'
import { FeatureInstallTask } from './FeatureInstallTask'
import {
  FeatureDistributions,
  type FeatureDistributionSource,
  type FeatureRelease,
} from './FeatureDistributions'

const OfficialHostProviders = new Map([
  ['velaros:browser', 'browser'],
  ['velaros:devtools', 'browser'],
  ['velaros:cdp', 'browser'],
  ['velaros:cua', 'computeruse'],
  ['velaros:office', 'office'],
  ['velaros:markitdown', 'markitdown'],
])

interface SkillResource {
  id: string
  scope: SkillDocument['scope']
  summary: string
  default?: boolean
}

export interface SessionFeatureHost extends FeatureHost {
  discover(signal: AbortSignal): Promise<readonly SkillResource[]>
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
  private readonly activationListeners = new Set<
    (id: string, enabled: boolean) => void | Promise<void>
  >()
  private mutationTail: Promise<void> = Promise.resolve()
  private readonly pending = new Map<string, FeatureInstallTask>()
  private readonly mutations = new Set<Promise<unknown>>()
  private readonly definitions = new Map<string, InstalledFeatureDefinition>()
  private readonly bundledSkills = new Map<string, readonly SkillDocument[]>()
  private currentCatalog: FeatureCatalogSnapshot = { request: 0, records: [], features: [] }
  private catalogRequest = 0
  private readonly shutdown = new AbortController()
  private disposed = false
  public readonly distributions: FeatureDistributions

  public constructor(
    public readonly runtime: SkillRegistryApi,
    private readonly importer: FeatureImport,
    private readonly archives: PluginStore,
    distribution: FeatureDistributionSource,
    private readonly people: Pick<PeopleStore, 'removeDefaultFeature'>,
    private readonly templates?: Pick<PersonTemplateStore, 'skills'>,
    private readonly activation?: FeatureActivationPreferences,
    public readonly skillRoot?: string
  ) {
    this.distributions = new FeatureDistributions(archives, distribution)
  }

  public get profile(): 'lite' | 'pro' {
    return this.activation?.profile ?? 'pro'
  }

  public isEnabled(id: string): boolean {
    const installed = this.currentCatalog.features.find((item) => item.id === id)
    if (!installed?.installed && !BuiltinDesktopFeatures.some((feature) => feature.id === id))
      return false
    return this.allowsActivation(id)
  }

  /** 运行包注册表和会话另外核验安装与代次，独立包可在其余目录项损坏时正常读取。 */
  private allowsActivation(id: string): boolean {
    if (!this.requestedEnabled(id)) return false
    const installed = this.currentCatalog.features.find((item) => item.id === id)
    if (!installed?.featureDependencies?.length) return true
    return enabledFeatureIds(this.currentCatalog.features, (key) => this.requestedEnabled(key)).has(
      id
    )
  }

  private requestedEnabled(id: string): boolean {
    const builtin = BuiltinDesktopFeatures.find((item) => item.id === id)
    if (builtin) {
      const byDefault = builtin.pro && this.profile === 'pro'
      return this.activation?.enabled(id, byDefault) ?? byDefault
    }
    return this.activation?.enabled(id, true) ?? true
  }

  /** 每一轮发现、租约申请和每一次宿主调用都经过当前能力开关。 */
  public readonly executionRegistry: Pick<
    SkillRegistryApi,
    'list' | 'acquire' | 'assertGranted' | 'collect'
  > = {
    list: async () =>
      (await this.runtime.list()).filter((item) => this.isEnabled(item.manifest.name)),
    acquire: (selection = []) => {
      if (selection.some((item) => !this.isEnabled(item.name)))
        throw new AppError('UNAVAILABLE', 'Selected Feature is disabled')
      return this.runtime.acquire(selection)
    },
    assertGranted: async (name, generation, operation) => {
      if (!this.isEnabled(name)) throw new AppError('PERMISSION', 'Feature is disabled')
      if (operation === ScheduledTaskCapability.specifier) {
        const bundled = this.currentCatalog.records.find(
          (record) => record.builtin && record.manifest.name === ScheduledTaskFeatureId
        )
        if (name !== ScheduledTaskFeatureId || bundled?.generation !== generation)
          throw new AppError(
            'PERMISSION',
            'Only the bundled scheduled-tasks package owns this module.'
          )
      }
      const provider = OfficialHostProviders.get(operation)
      if (provider && !this.resourceRoot(provider))
        throw new AppError('UNAVAILABLE', 'Required Feature is unavailable')
      await this.runtime.assertGranted(name, generation, operation)
    },
    collect: () => this.runtime.collect(),
  }

  public async readViewAsset(generation: string, path: string): Promise<Nullable<Response>> {
    const record = this.currentCatalog.records.find((item) => item.generation === generation)
    if (!record || !this.isEnabled(record.manifest.name)) return null
    const feature = this.currentCatalog.features.find((item) => item.generation === generation)
    if (!feature) return null
    const { distributionId } = feature
    const contributes = availableContributions(
      feature,
      this.currentCatalog.features,
      enabledFeatureIds(this.currentCatalog.features, (id) => this.requestedEnabled(id))
    )
    const officePreview =
      distributionId === 'office' && path.startsWith('resources/office/preview/')
    const pages = officePreview
      ? [{ view: 'resources/office/preview/index.html' }]
      : contributes?.pages
    if (!pages?.length) return null
    const lease = await this.runtime.acquire([
      { name: record.manifest.name, generation, grants: [] },
    ])
    try {
      const result = await readFeatureViewAsset(record.directory, pages, path)
      if (result && officePreview) result.headers.set('X-VelarOS-Office-Preview', '1')
      return this.isEnabled(record.manifest.name) &&
        this.currentCatalog.records.some((item) => item.generation === generation)
        ? result
        : null
    } finally {
      await lease.release()
    }
  }

  public subscribeActivation(
    listener: (id: string, enabled: boolean) => void | Promise<void>
  ): () => void {
    this.activationListeners.add(listener)
    return () => {
      this.activationListeners.delete(listener)
    }
  }

  public setEnabled(id: string, enabled: boolean): Promise<void> {
    return this.mutate(() => this.changeActivation(id, enabled))
  }

  private async changeActivation(
    id: string,
    enabled: boolean,
    signal?: AbortSignal
  ): Promise<void> {
    const preferences = this.activation
    if (!preferences) throw new AppError('UNAVAILABLE', 'Feature activation is unavailable')
    const feature = (await this.readCatalog()).features.find((item) => item.id === id)
    if (!feature?.installed || feature.enabled === undefined)
      throw new AppError('NOT_FOUND', 'Configurable Feature is not installed')
    const previous = this.requestedEnabled(id)
    if (previous === enabled && feature.enabled === enabled) return
    if (enabled)
      await this.validateSnapshot(
        (feature.generation && this.definitions.get(feature.generation)) || feature
      )
    signal?.throwIfAborted()
    preferences.setEnabled(id, enabled)
    const attempted = []
    try {
      for (const listener of this.activationListeners) {
        attempted.push(listener)
        await listener(id, enabled)
      }
    } catch (error) {
      preferences.setEnabled(id, previous)
      for (const listener of attempted.reverse()) {
        try {
          await listener(id, feature.enabled)
        } catch (rollbackError) {
          Log.tag('FeatureService').caught('恢复 Feature 启停状态失败', rollbackError)
        }
      }
      throw error
    }
    await this.changed({ kind: 'activation', id, enabled })
  }

  /** 串行核验用户刚批准的安装代次或归档，设置页和 Agent 使用同一个安装与启停实现。 */
  public applyAgentApproval(
    expected: DesktopFeature,
    release: LooseOptional<FeatureRelease>,
    cancellation: AbortSignal
  ): Promise<DesktopFeature> {
    const signal = AbortSignal.any([
      cancellation,
      this.shutdown.signal,
      AbortSignal.timeout(PluginLimits.timeoutMs),
    ])
    return this.mutate(async () => {
      signal.throwIfAborted()
      const find = async () =>
        (await this.readCatalog()).features.find((item) => item.id === expected.id)
      const current = await find()
      if (
        !current ||
        current.installed !== expected.installed ||
        current.generation !== expected.generation ||
        current.distributionId !== expected.distributionId ||
        current.enabled !== expected.enabled
      )
        throw new AppError('CONFLICT', 'Feature changed while waiting for approval')
      signal.throwIfAborted()
      if (!current.installed) {
        if (!release || !current.distributionId || release.id !== current.distributionId)
          throw new AppError('CONFLICT', 'Approved Feature release is missing')
        await this.installDistribution(release.id, signal, { approved: release })
        await this.runtime.collect()
      }
      signal.throwIfAborted()
      if (!this.isEnabled(current.id)) await this.changeActivation(current.id, true, signal)
      const ready = await find()
      if (!ready?.installed || !this.isEnabled(ready.id))
        throw new AppError('UNAVAILABLE', 'A required Feature dependency is unavailable')
      return ready
    })
  }

  public subscribe(listener: FeatureListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public async initialize(): Promise<void> {
    await this.readCatalog()
  }

  /** 只读供已认证的本机 API 枚举审核分发的作者包，调用前仍按安装代次取得租约。 */
  public publishedApiFeatures(): readonly DesktopFeature[] {
    return this.currentCatalog.features.filter(
      (item) =>
        item.distributionId === item.id &&
        item.installed &&
        item.generation &&
        item.contributes?.api?.length &&
        this.isEnabled(item.id)
    )
  }

  public async fileSkills(signal: AbortSignal): Promise<SkillDocument[]> {
    return this.skillRoot ? indexSkillDocuments(this.skillRoot, 'global', signal) : []
  }

  public async settingsCatalog(): Promise<readonly DesktopFeature[]> {
    const files = await this.fileSkills(this.shutdown.signal)
    return [
      ...(await this.catalog()),
      ...files.map(
        (doc): DesktopFeature => ({
          id: doc.id,
          name: doc.name,
          description: doc.summary,
          prompt: doc.path,
          version: '',
          source: 'markdown',
          instructions: doc.path,
          diagnostics: [],
          toolDependencies: [],
          generation: null,
          installed: true,
          builtin: false,
          grants: [],
          schemaVersion: 1,
          fileSkill: true,
          category: 'skill',
        })
      ),
    ]
  }

  public async catalog(): Promise<readonly DesktopFeature[]> {
    return structuredClone((await this.readCatalog()).features)
  }

  public refreshDistributions(): Promise<void> {
    return this.distributions.refresh(this.shutdown.signal)
  }

  public async exportArchive(
    selection: FeatureExportSelection,
    destination: string,
    cancellation: AbortSignal
  ): Promise<void> {
    const signal = AbortSignal.any([cancellation, this.shutdown.signal])
    signal.throwIfAborted()
    const { id, generation } = selection
    const record = (await this.runtime.list()).find((item) => item.manifest.name === id)
    if (!record && !(this.activation && BuiltinDesktopFeatures.some((item) => item.id === id)))
      throw new AppError('NOT_FOUND', 'Feature is not installed')
    if ((record?.generation ?? null) !== generation)
      throw new AppError('CONFLICT', 'Feature installation changed before export')
    const official = this.archives.catalog().some((item) => `@velaros-ai/skill-${item.id}` === id)
    const platform = !record || record.builtin ? 'builtin' : official ? 'official' : undefined
    await writeFeatureArchive({ id, record, platform, registry: this.runtime, destination, signal })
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

  /** 仅返回目录已从该不可变代次的 v2 作者清单验证过的模块。 */
  public authorModules(record: SkillRecord) {
    const author = this.definitions.get(record.generation)?.author
    return author?.id === record.manifest.name ? (author.runtime?.modules ?? []) : []
  }

  private describeInstalledFeature(
    record: SkillRecord,
    definition: InstalledFeatureDefinition
  ): DesktopFeature {
    const { author, operations: _operations, ...product } = definition
    return {
      ...product,
      ...(author?.contributes ? { contributes: author.contributes } : {}),
      ...(author?.featureDependencies ? { featureDependencies: author.featureDependencies } : {}),
      generation: record.generation,
      installed: true,
      builtin: !!record.builtin,
      delivery: record.builtin ? 'builtin' : 'external',
      ...(this.activation ? { enabled: this.requestedEnabled(definition.id) } : {}),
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
    if (this.activation)
      for (const {
        id,
        name,
        description,
        defaultLocale,
        translations,
        category,
      } of BuiltinDesktopFeatures) {
        // 有随包代理资源时由真实安装记录提供版本、代次、说明和授权。
        if (installed.some((feature) => feature.builtin && feature.id === id)) continue
        installed.push({
          schemaVersion: 1,
          category,
          id,
          name,
          description,
          defaultLocale,
          translations,
          version: '1.0.0',
          prompt: '',
          source: 'native',
          diagnostics: [],
          toolDependencies: [],
          generation: null,
          installed: true,
          builtin: true,
          delivery: 'builtin',
          enabled: this.isEnabled(id),
          grants: [],
        })
      }
    const releases = [
      ...this.archives.catalog().map((item) => ({
        featureId: `@velaros-ai/skill-${item.id}`,
        permissions: item.permissions,
        item,
      })),
      ...this.distributions
        .authorCatalog()
        .map((item) => ({ featureId: item.id, permissions: [], item })),
    ]
    for (const { featureId, permissions, item } of releases) {
      const existing = installed.find((feature) => feature.distributionId === item.id)
      if (existing) {
        installed[installed.indexOf(existing)] = {
          ...existing,
          // 同版官方插件的展示文案跟随桌面目录，避免已安装归档保留旧说明。
          ...(existing.version === item.version && 'runtime' in item
            ? {
                category: item.category,
                name: item.name,
                description: item.description,
                defaultLocale: item.defaultLocale,
                translations: item.translations,
              }
            : {}),
          availableVersion: this.distributions.availableVersion(item, existing.version),
        }
        continue
      }
      if (installed.some((feature) => feature.id === featureId)) continue
      installed.push({
        schemaVersion: 1,
        id: featureId,
        category: item.category,
        name: item.name,
        description: item.description,
        defaultLocale: item.defaultLocale,
        translations: item.translations,
        version: this.distributions.availableVersion(item),
        prompt: '',
        source: 'native',
        diagnostics: [],
        toolDependencies: [],
        generation: null,
        installed: false,
        builtin: false,
        delivery: 'external',
        grants: [],
        distributionId: item.id,
        permissions,
      })
    }
    const active = enabledFeatureIds(installed, (id) => this.requestedEnabled(id))
    const features = installed.map((feature) => ({
      ...feature,
      ...(feature.enabled === undefined ? {} : { enabled: active.has(feature.id) }),
      ...(feature.contributes
        ? { contributes: availableContributions(feature, installed, active) }
        : {}),
    }))
    const snapshot = { request, records, features }
    if (request > this.currentCatalog.request) this.currentCatalog = snapshot
    return snapshot
  }

  public async validate(path: string, signal: AbortSignal): Promise<FeatureDefinition> {
    const prepared = await this.importer.prepare(path, signal)
    try {
      await this.runtime.validate(prepared.directory, signal)
      await this.validateSnapshot(prepared.definition)
      return prepared.definition
    } finally {
      await prepared.release()
    }
  }

  private async validateSnapshot(candidate: InstalledFeatureDefinition): Promise<void> {
    if (!candidate.author && ![...this.definitions.values()].some((item) => item.author)) return
    const current = await this.readCatalog()
    const others = current.features.filter((item) => item.installed && item.id !== candidate.id)
    const resumed = enabledFeatureIds(
      [
        ...others,
        {
          id: candidate.id,
          version: candidate.version,
          installed: true,
          featureDependencies: candidate.author?.featureDependencies,
        },
      ],
      (id) => id === candidate.id || this.requestedEnabled(id)
    )
    const members = others.filter((item) => item.enabled !== false || resumed.has(item.id))
    const manifests: FeatureManifestV2[] = []
    const operations = [...(candidate.operations ?? [])]
    for (const item of members) {
      const definition = item.generation ? this.definitions.get(item.generation) : undefined
      manifests.push(definition?.author ?? manifestForHostFeature(item))
      operations.push(...(definition?.operations ?? []))
    }
    manifests.push(candidate.author ?? manifestForHostFeature(candidate))
    featureManifestSdk.validateSnapshot(manifests, { hostApiVersion: DesktopHostApi, operations })
  }

  private async installSource(
    request: SkillInstallRequest,
    signal: AbortSignal,
    format?: 'codex',
    distributionId?: string,
    authorRelease?: { id: string; version: string }
  ): Promise<DesktopFeature> {
    const prepared =
      distributionId && !authorRelease
        ? await this.importer.prepareDistribution(request.directory, distributionId, signal)
        : await this.importer.prepare(request.directory, signal, format, authorRelease)
    try {
      const definition = prepared.definition
      if (
        definition.distributionId !== distributionId ||
        (!distributionId &&
          this.archives.catalog().some((item) => `@velaros-ai/skill-${item.id}` === definition.id))
      )
        throw new AppError('PERMISSION', 'Install official Features from the distribution catalog')
      if (BuiltinDesktopFeatures.some((item) => item.id === definition.id))
        throw new AppError('CONFLICT', 'Feature identity belongs to Desktop')
      if (distributionId && !authorRelease)
        await verifyOfficialResources(join(prepared.directory, 'resources'), distributionId)
      const distribution = definition.distributionId
        ? this.archives.catalog().find((item) => item.id === definition.distributionId)
        : undefined
      if (!distributionId || authorRelease) {
        const records = await this.runtime.list()
        const previous = records.find((item) => item.manifest.name === definition.id)
        if (definition.id.startsWith('local-tool-')) {
          const [command] = definition.toolDependencies
          if (
            !command ||
            definition.toolDependencies.length !== 1 ||
            !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/u.test(command)
          )
            throw new AppError('VALIDATION', 'A local tool needs one command name')
          if (
            commonToolId(command) ||
            environmentTools.some((name) => name === toolCommand(command))
          )
            throw new AppError('CONFLICT', 'Reuse the built-in tool card')
          if (previous) throw new AppError('CONFLICT', 'A saved Feature already uses this ID')
          for (const record of records) {
            if (!record.manifest.name.startsWith('local-tool-')) continue
            const saved = await this.readInstalledFeature(record)
            if (saved.toolDependencies.some((name) => toolCommand(name) === toolCommand(command)))
              throw new AppError('CONFLICT', 'A saved tool already uses this command')
          }
        }
        if (previous && !previous.builtin) {
          if (
            (await readFeatureOrigin(previous.directory)).source !==
            (await readFeatureOrigin(prepared.directory)).source
          )
            throw new AppError('CONFLICT', 'Another source already owns this Feature ID')
        }
      }
      await this.validateSnapshot(definition)
      const record = await this.runtime.install(
        { ...request, directory: prepared.directory },
        signal
      )
      this.definitions.set(record.generation, definition)
      const feature = {
        ...this.describeInstalledFeature(record, definition),
        ...(distribution
          ? {
              availableVersion: this.distributions.availableVersion(
                distribution,
                record.manifest.version
              ),
            }
          : {}),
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
    const task = new FeatureInstallTask(request.requestId, request.updateVersion)
    this.pending.set(request.requestId, task)
    try {
      await this.mutate(async () => {
        if (request.localToolId) return this.installLocalTool(request.localToolId, task.signal)
        if (request.codexDirectory)
          await this.installSource(
            { directory: request.codexDirectory, allowDependencyScripts: false },
            task.signal,
            'codex'
          )
        else if (request.path)
          await this.installSource(
            { directory: request.path, allowDependencyScripts: request.allowDependencyScripts },
            task.signal
          )
        else if (request.distributionId)
          await this.installDistribution(request.distributionId, task.signal, {
            allowDependencyScripts: request.allowDependencyScripts,
            task,
          })
        else
          throw new AppError(
            'VALIDATION',
            'Feature installation needs a local path or distribution identity'
          )
        await this.runtime.collect()
      })
    } finally {
      this.pending.delete(request.requestId)
      task.dispose()
    }
  }

  /** 关闭先封闭变更准入，再等待全部已受理的安装和卸载完成。 */
  private async mutate<T>(operation: () => Promise<T>): Promise<T> {
    if (this.disposed) throw new AppError('CLOSED', 'Feature service is closed')
    const pending = this.mutationTail.then(operation)
    this.mutationTail = pending.then(
      () => {},
      () => {}
    )
    this.mutations.add(pending)
    try {
      return await pending
    } finally {
      this.mutations.delete(pending)
    }
  }

  private async installLocalTool(id: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const command = commonTools.get(id)?.commands[0]
    if (
      !command ||
      !(await this.readCatalog()).features.some(
        (item) => item.id === id && item.builtin && item.installed
      )
    )
      throw new AppError('VALIDATION', 'Unknown built-in tool')
    // 点击下载只授权这一张内置卡片。沿用宿主的发行包校验，不接受页面传入的命令、URL 或安装脚本。
    const installer = new EnvironmentManager({
      model: false,
      signal,
      language: 'zh',
      allowed: (tool) => tool === command && !this.disposed,
      approve: async () => true,
    })
    const result = await installer.prepare(command, 'Install selected plugin tool', signal)
    if (result.status !== 'available' && result.status !== 'installed')
      throw userFacingError('UNAVAILABLE', 'Could not install the selected tool', {
        key: 'settings.featureToolInstallFailed',
      })
  }

  private async installDistribution(
    id: string,
    signal: AbortSignal,
    options: {
      allowDependencyScripts?: boolean
      seedOnly?: boolean
      approved?: FeatureRelease
      task?: FeatureInstallTask
    }
  ): Promise<void> {
    const { allowDependencyScripts = false, seedOnly = false, approved, task } = options
    const current = this.currentCatalog.features.find(
      (item) => item.installed && item.distributionId === id
    )
    await this.distributions.install(
      id,
      current?.version,
      seedOnly,
      signal,
      (directory, authorRelease) =>
        this.installSource(
          { directory, allowDependencyScripts: authorRelease ? false : allowDependencyScripts },
          signal,
          undefined,
          id,
          authorRelease
        ),
      approved,
      task
    )
  }

  public setDownloadPaused(requestId: string, paused: boolean): void {
    this.pending.get(requestId)?.setPaused(paused)
  }

  public cancel(requestId: string): void {
    this.pending.get(requestId)?.abort()
  }

  public remove(id: string): Promise<void> {
    return this.mutate(async () => {
      if (BuiltinDesktopFeatures.some((item) => item.id === id))
        throw new AppError('CONFLICT', 'Bundled desktop features can be disabled')
      let removed = false
      let memberDefaultsChanged = false
      const distribution = this.currentCatalog.features.find(
        (feature) => feature.id === id
      )?.distributionId
      try {
        memberDefaultsChanged = await this.people.removeDefaultFeature(id, async () => {
          await this.runtime.remove(id)
          removed = true
          if (distribution) this.activation?.finishSeed(distribution)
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
    const feature = snapshot.features.find(
      (item) => item.installed && item.distributionId === id && this.isEnabled(item.id)
    )
    const record = snapshot.records.find((item) => item.manifest.name === feature?.id)
    return record ? join(record.directory, 'resources') : null
  }

  public permissions(): ReadonlyArray<{
    id: 'screen-recording' | 'accessibility'
    plugin: string
  }> {
    return this.currentCatalog.features
      .filter((item) => item.installed && this.isEnabled(item.id))
      .flatMap((item) =>
        (item.permissions ?? [])
          .filter(
            (id): id is 'screen-recording' | 'accessibility' =>
              id === 'screen-recording' || id === 'accessibility'
          )
          .map((id) => ({ id, plugin: item.id }))
      )
  }

  public async collect(): Promise<void> {
    await this.mutate(async () => {
      await this.initialize()
      await this.archives.collect()
      await this.runtime.collect()
    })
  }

  /** 完整介质就绪后主动准备本地资源。单个归档损坏不阻塞主窗口，也不影响其他包。 */
  public async prepareBundled(): Promise<void> {
    const preferences = this.activation
    if (!preferences || preferences.profile !== 'pro') return
    const seeds = this.archives.seeds()
    for (const id of Object.keys(seeds)) {
      if (this.disposed) return
      if (!seeds[id] || !preferences.needsSeed(id)) continue
      try {
        await this.mutate(async () => {
          if (!preferences.needsSeed(id)) return
          if (
            !this.currentCatalog.features.some(
              (item) => item.installed && item.distributionId === id
            )
          )
            await this.installDistribution(id, this.shutdown.signal, { seedOnly: true })
          preferences.finishSeed(id)
        })
      } catch (error) {
        if (this.disposed) return
        Log.tag('FeatureService').caught(`离线 Feature ${id} 准备失败`, error)
      }
    }
  }

  /** 只交付会话快照与当前安装库共同持有的代次。 */
  public async available(session: SkillSessionApi): Promise<readonly SkillRecord[]> {
    const generations = new Map(
      session.catalog.map((item) => [item.manifest.name, item.generation])
    )
    return (await this.runtime.list()).filter(
      (item) =>
        this.isEnabled(item.manifest.name) &&
        generations.get(item.manifest.name) === item.generation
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
    documents.push(...(await this.fileSkills(signal)))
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
      // 会话加载目录只列该租约可用的包。待安装和待启用条目由 feature-center 提供。
      list: async () =>
        Promise.all(
          (await this.available(session)).map(async (record) =>
            modelFeatureSummary(await this.readInstalledFeature(record))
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
              category: 'skill',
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
        if (!this.allowsActivation(name)) throw new AppError('UNAVAILABLE', 'Feature is disabled')
        const record = await session.activate(name, signal)
        const current = (await this.runtime.list()).find(
          (item) => item.manifest.name === name && item.generation === record.generation
        )
        if (!current || !this.allowsActivation(name))
          throw new AppError('CONFLICT', 'Feature installation changed while loading')
        const feature = await this.readInstalledFeature(current)
        const instructions = await this.importer.readInstructions(
          record.directory,
          doc?.path ?? record.manifest.contribution.instructions
        )
        signal.throwIfAborted()
        if (!this.allowsActivation(name)) throw new AppError('UNAVAILABLE', 'Feature is disabled')
        return {
          feature: modelFeatureSummary(feature),
          directory: doc
            ? dirname(join(record.directory, doc.path))
            : record.manifest.contribution.instructions === 'codex/SKILL.md'
              ? join(record.directory, 'codex')
              : record.directory,
          instructions,
        }
      },
      validate: async ({ path }, signal) =>
        modelFeatureDefinition(await this.validate(resolve(cwd, path), signal)),
      install: (input, signal) =>
        this.mutate(async () => {
          const feature = await this.installSource(
            {
              directory: resolve(cwd, input.path),
              allowDependencyScripts: input.allowDependencyScripts,
            },
            signal
          )
          return modelFeatureSummary(feature)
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
    this.shutdown.abort()
    for (const task of this.pending.values()) task.abort()
    await Promise.allSettled([...this.mutations])
    this.listeners.clear()
    this.activationListeners.clear()
  }
}
