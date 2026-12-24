import type { SkillActivation, SkillSessionApi } from '@velaros-ai/capabilities/skills'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  OperationContext,
  OperationDefinition,
  OperationModuleDefinition,
  OperationSurface,
} from '@velaros-ai/velaros/kernel'

import type { FeatureService } from '../services/FeatureService'

/** 只预注册宿主随包提供的固定合同。Kernel 仍然负责参数、模式、权限和调用回执。 */
export function conversationFeatureHost(options: {
  surface: OperationSurface
  /** 外部浏览器使用独立模块名，权限仍归同一浏览器操作。 */
  grant?: string
  features: FeatureService
  session(id: string): SkillSessionApi | undefined
  owner(record: SkillActivation, sessionId: string): boolean
  bind(record: SkillActivation, sessionId: string): OperationModuleDefinition | undefined
}) {
  const { surface, features, grant = surface.specifier } = options
  const owner = (sessionId: string) =>
    options
      .session(sessionId)
      ?.catalog.find(
        (record) =>
          record.grants.includes(grant) &&
          features.isEnabled(record.manifest.name) &&
          options.owner(record, sessionId)
      )
  const operations: Record<string, OperationDefinition> = {}
  for (const name of surface.methods) {
    const { hasInput: _hasInput, ...descriptor } = surface.operations[name]!
    operations[name] = {
      ...descriptor,
      run: async (input: unknown, call: OperationContext) => {
        const id = call.invocation.sessionId
        const record = owner(id)
        if (!record)
          throw new AppError('PERMISSION', `Feature is unavailable: ${surface.specifier}`)
        const changed = () =>
          new AppError('CONFLICT', `Feature installation changed: ${record.manifest.name}`)
        const revoke = new AbortController()
        const stop = features.subscribe((change) => {
          if (change.id === record.manifest.name) revoke.abort(changed())
        })
        const stopActivation = features.subscribeActivation((feature, enabled) => {
          if (feature === record.manifest.name && !enabled) revoke.abort(changed())
        })
        const signal = AbortSignal.any([call.signal, revoke.signal])
        try {
          const active = await options.session(id)!.activate(record.manifest.name, signal)
          if (active.generation !== record.generation || !active.grants.includes(grant))
            throw changed()
          await features.executionRegistry.assertGranted(
            record.manifest.name,
            active.generation,
            grant
          )
          signal.throwIfAborted()
          if (owner(id)?.generation !== active.generation) throw changed()
          const bound = options.bind(active, id)
          const operation = bound?.operations[name]
          // 只转发同一宿主合同的无预处理操作。包提供的动态 JS 实现仍由 Platform 自己装配。
          if (bound?.surface !== surface || !operation || operation.prepare || operation.reconcile)
            throw changed()
          const run =
            call.invocation.mode === 'observe' && operation.observe
              ? operation.observe
              : operation.run
          return await run(input, { ...call, signal })
        } finally {
          stopActivation()
          stop()
        }
      },
    }
  }
  const module: OperationModuleDefinition = {
    binding: {
      moduleId: surface.specifier,
      instanceId: surface.specifier,
      generation: 1,
      schemaRevision: surface.revision,
    },
    surface,
    operations,
    summary: surface.specifier,
  }
  return { module, available: (sessionId: string) => Boolean(owner(sessionId)) }
}
