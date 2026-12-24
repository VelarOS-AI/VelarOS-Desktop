import type { SkillActivation, SkillSessionApi } from '@velaros-ai/capabilities/skills'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  listFeatureActionOperations,
  readFeatureActionModule,
} from '../../infrastructure/storage/FeatureActionModule'
import type { FeatureService } from '../services/FeatureService'
import type { ReadyFeature } from './ConversationFeatureRefresh'

export interface ConversationOperationRunner {
  runJson(
    source: string,
    operation: string,
    input: unknown,
    hasInput: boolean,
    signal: AbortSignal
  ): Promise<unknown>
}

export interface AuthorOperationSelection {
  id: string
  generation: string
}

export interface AuthorOperationCall extends AuthorOperationSelection {
  module: string
  operation: string
  input?: unknown
}

/** Feature 中心的一次 ready 回执仅向该执行会话开放已授权的纯操作。 */
export class ConversationAuthorOperations {
  private readonly receipts = new WeakMap<SkillSessionApi, Map<string, string>>()

  public constructor(
    private readonly features: FeatureService,
    private readonly runner: ConversationOperationRunner
  ) {}

  public admit(session: SkillSessionApi, target: ReadyFeature): void {
    if (!target.generation) return
    const receipts = this.receipts.get(session) ?? new Map<string, string>()
    receipts.set(target.id, target.generation)
    this.receipts.set(session, receipts)
  }

  private selected(session: SkillSessionApi, target: AuthorOperationSelection): SkillActivation {
    const record = session.catalog.find(
      (item) => item.manifest.name === target.id && item.generation === target.generation
    )
    if (!record || this.receipts.get(session)?.get(target.id) !== target.generation)
      throw new AppError(
        'PERMISSION',
        'Request this Feature in the current session before using its operations'
      )
    return record
  }

  private async withModules<T>(
    record: SkillActivation,
    modules: readonly string[],
    request: AbortSignal,
    work: (pinned: SkillActivation, check: () => Promise<void>, signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    const id = record.manifest.name
    const { generation } = record
    const registry = this.features.executionRegistry
    const changed = () =>
      new AppError('PERMISSION', 'Feature operation approval is no longer current')
    const revoke = new AbortController()
    const stop = this.features.subscribe((event) => {
      if (event.id === id || !this.features.isEnabled(id)) revoke.abort(changed())
    })
    const stopActivation = this.features.subscribeActivation((name, enabled) => {
      if ((name === id && !enabled) || !this.features.isEnabled(id)) revoke.abort(changed())
    })
    const signal = AbortSignal.any([request, revoke.signal])
    const check = async () => {
      signal.throwIfAborted()
      if (!this.features.isEnabled(id)) throw changed()
      for (const module of modules) await registry.assertGranted(id, generation, module)
      signal.throwIfAborted()
    }
    try {
      const declared = this.features.authorModules(record)
      if (
        !modules.length ||
        modules.some(
          (name) => !record.grants.includes(name) || !declared.some((item) => item.module === name)
        )
      )
        throw new AppError('PERMISSION', 'Expected a granted module of this v2 author Feature')
      await check()
      const lease = await registry.acquire([{ name: id, generation, grants: modules }])
      try {
        const pinned = lease.skills.find(
          (item) => item.manifest.name === id && item.generation === generation
        )
        if (!pinned || !modules.every((name) => pinned.grants.includes(name))) throw changed()
        await check()
        const value = await work(pinned, check, signal)
        await check()
        return value
      } finally {
        await lease.release()
      }
    } finally {
      stopActivation()
      stop()
    }
  }

  public describe(record: SkillActivation, modules: readonly string[], signal: AbortSignal) {
    return this.withModules(record, modules, signal, async (pinned) => {
      const operations = []
      for (const module of modules)
        operations.push(...(await listFeatureActionOperations(pinned, module)))
      return operations
    })
  }

  public list(session: SkillSessionApi, target: AuthorOperationSelection, signal: AbortSignal) {
    const record = this.selected(session, target)
    const modules = this.features
      .authorModules(record)
      .map((item) => item.module)
      .filter((name) => record.grants.includes(name))
    return modules.length ? this.describe(record, modules, signal) : Promise.resolve([])
  }

  public invoke(session: SkillSessionApi, call: AuthorOperationCall, signal: AbortSignal) {
    const selected = this.selected(session, call)
    return this.withModules(
      selected,
      [call.module],
      signal,
      async (record, check, cancellation) => {
        const contract = await readFeatureActionModule(record, call.module, call.operation)
        const supplied = Object.hasOwn(call, 'input')
        if (
          supplied
            ? !contract.hasInput || !contract.input.safeParse(call.input).success
            : contract.requiresInput
        )
          throw new AppError('VALIDATION', 'Input differs from the Feature operation contract')
        await check()
        const value = await this.runner.runJson(
          contract.source,
          call.operation,
          call.input,
          supplied,
          cancellation
        )
        if (!contract.output.safeParse(value).success)
          throw new AppError('VALIDATION', 'Output differs from the Feature operation contract')
        return { value }
      }
    )
  }
}
