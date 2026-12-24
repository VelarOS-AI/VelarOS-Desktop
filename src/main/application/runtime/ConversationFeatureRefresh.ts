import {
  createSkillSession,
  type SkillActivation,
  type SkillSessionApi,
} from '@velaros-ai/capabilities/skills'
import { AppError } from '@velaros-ai/velaros/core/error'

import { settleTasks } from '../../utils/async'
import type { FeatureService, SessionFeatureHost } from '../services/FeatureService'

export interface ReadyFeature {
  id: string
  generation: Nullable<string>
}

type BuildHost = (skills: SkillSessionApi, signal: AbortSignal) => Promise<SessionFeatureHost>

/** 一个执行会话只接纳回执指定的代次。后台程序仍由原租约持有文件。 */
export class ConversationFeatureRefresh implements SkillSessionApi {
  private pending = Promise.resolve()
  private readonly sessions = new Set<SkillSessionApi>()
  private readonly lifetime = new AbortController()
  private readonly generations: Map<string, string>
  private currentHost?: SessionFeatureHost

  public constructor(
    private current: SkillSessionApi,
    private readonly features: Pick<FeatureService, 'executionRegistry' | 'catalog' | 'isEnabled'>
  ) {
    this.sessions.add(current)
    this.generations = new Map(
      current.catalog.map((record) => [record.manifest.name, record.generation])
    )
  }

  public get catalog() {
    return this.current.catalog
  }
  public get environment() {
    return this.current.environment
  }
  public get skills() {
    return this.current.skills
  }
  public get host() {
    return this.currentHost
  }

  /** 目录启用不代表本轮已接纳该代次，宿主操作还需要此执行会话的实际端口。 */
  public status(
    target: ReadyFeature,
    hostAvailable: (name: string) => boolean
  ): 'ready' | 'enabled' | 'next-run' {
    const generation = this.generations.get(target.id)
    if (generation && generation !== target.generation) return 'next-run'
    const record = this.catalog.find(
      (item) => item.manifest.name === target.id && item.generation === target.generation
    )
    if (!record) return 'enabled'
    const hosts = record.manifest.contribution.hostCapabilities ?? []
    return hosts.every((name) => record.grants.includes(name) && hostAvailable(name))
      ? 'ready'
      : 'next-run'
  }

  public async initialize(build: BuildHost, signal: AbortSignal): Promise<void> {
    this.currentHost = await build(this, signal)
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.pending.then(work)
    this.pending = result.then(
      () => {},
      () => {}
    )
    return result
  }

  public activate(name: string, request: AbortSignal) {
    const signal = AbortSignal.any([request, this.lifetime.signal])
    return this.serialize(() => {
      signal.throwIfAborted()
      if (this.generations.has(name) && !this.catalog.some((item) => item.manifest.name === name))
        throw new AppError('CONFLICT', `Feature installation changed: ${name}`)
      return this.current.activate(name, signal)
    })
  }

  public acquireRuntime(signal: AbortSignal) {
    return this.serialize(async () => {
      const check = () => {
        signal.throwIfAborted()
        this.lifetime.signal.throwIfAborted()
      }
      check()
      const installed = await this.features.executionRegistry.list()
      check()
      const live = new Map(installed.map((record) => [record.manifest.name, record.generation]))
      const active = this.skills.filter(
        (skill) => live.get(skill.manifest.name) === skill.generation
      )
      if (active.length !== this.skills.length) {
        // 撤回后可以继续用基础 Node 与 Feature 中心，旧包只由在途程序的租约保留。
        const remaining = new Map(
          this.catalog
            .filter((item) => live.get(item.manifest.name) === item.generation)
            .map((item) => [item.manifest.name, item.generation])
        )
        const next = await this.snapshot(remaining, active)
        check()
        this.current = next
      }
      const lease = await this.current.acquireRuntime(signal)
      return {
        ...lease,
        environment: {
          ...lease.environment,
          skills: lease.environment.skills.filter(
            (skill) => live.get(skill.name) === this.generations.get(skill.name)
          ),
        },
      }
    })
  }

  private async snapshot(
    admitted: ReadonlyMap<string, string>,
    active: readonly SkillActivation[]
  ) {
    const registry = this.features.executionRegistry
    const next = await createSkillSession({
      registry: {
        list: async () =>
          (await registry.list()).filter(
            (record) => admitted.get(record.manifest.name) === record.generation
          ),
        acquire: (selection) => registry.acquire(selection),
      },
      selection: active.map((skill) => ({
        name: skill.manifest.name,
        generation: skill.generation,
        grants: skill.grants,
      })),
    })
    this.sessions.add(next)
    return next
  }

  public refresh(
    target: ReadyFeature,
    request: AbortSignal,
    build: BuildHost,
    assertCurrent: () => void,
    validate: (record: SkillActivation, signal: AbortSignal) => void | Promise<void>
  ): Promise<void> {
    const signal = AbortSignal.any([request, this.lifetime.signal])
    const check = () => {
      signal.throwIfAborted()
      assertCurrent()
    }
    return this.serialize(async () => {
      check()
      const changed = () => new AppError('CONFLICT', `Feature installation changed: ${target.id}`)
      if (target.generation === null) {
        const current = (await this.features.catalog()).find((item) => item.id === target.id)
        check()
        if (
          !current?.builtin ||
          !current.installed ||
          current.generation !== null ||
          !this.features.isEnabled(target.id)
        )
          throw changed()
        return
      }
      const registry = this.features.executionRegistry
      const admitted = new Map(this.catalog.map((item) => [item.manifest.name, item.generation]))
      // 已准备的内核调用不能从一个代次静默改投另一个代次。
      if (this.generations.has(target.id) && this.generations.get(target.id) !== target.generation)
        throw changed()
      const verify = async () => {
        const installed = await registry.list()
        check()
        if (
          !installed.some(
            (record) =>
              record.manifest.name === target.id && record.generation === target.generation
          )
        )
          throw changed()
        return installed
      }
      const installed = await verify()
      const existing = this.catalog.find((item) => item.manifest.name === target.id)
      if (existing) {
        await validate(existing, signal)
        await verify()
        return
      }
      admitted.set(target.id, target.generation)
      const active = this.skills.filter((skill) =>
        installed.some(
          (record) =>
            record.manifest.name === skill.manifest.name && record.generation === skill.generation
        )
      )
      const next = await this.snapshot(admitted, active)
      try {
        check()
        const record = next.catalog.find(
          (item) => item.manifest.name === target.id && item.generation === target.generation
        )
        if (!record) throw changed()
        await validate(record, signal)
        // 先用候选快照索引说明；返回的 host.load 与所有宿主模块共用同一串行激活入口。
        const host = await build(
          {
            catalog: next.catalog,
            skills: next.skills,
            environment: next.environment,
            activate: (name, cancellation) => this.activate(name, cancellation),
            acquireRuntime: (cancellation) => this.acquireRuntime(cancellation),
            release: () => this.release(),
          },
          signal
        )
        await verify()
        check()
        this.generations.set(target.id, target.generation)
        this.current = next
        this.currentHost = host
      } catch (error) {
        await next.release()
        this.sessions.delete(next)
        throw error
      }
    })
  }

  public closeAdmission(): void {
    this.lifetime.abort()
  }

  public async release(): Promise<void> {
    this.closeAdmission()
    await this.pending
    await settleTasks(
      [...this.sessions].map((session) => async () => {
        await session.release()
        this.sessions.delete(session)
      }),
      'Feature session leases could not be released.'
    )
  }
}
