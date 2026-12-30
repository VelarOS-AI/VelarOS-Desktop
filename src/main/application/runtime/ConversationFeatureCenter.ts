import type { TaskScheduler } from '@velaros-ai/host-runtime/TaskScheduler'
import type { AppLocale } from '@velaros/ipc/protocol'
import { createCapabilityModule, type WorkflowProvider } from '@velaros-ai/velaros'
import type { OperationContext } from '@velaros-ai/velaros/kernel'

import { AgentFeatureCenterCapability } from '../../domain/rules/AgentFeatureCenterCapability'
import { AgentFeatureAccess } from '../services/AgentFeatureAccess'
import type { FeatureService } from '../services/FeatureService'

import type { ReadyFeature } from './ConversationFeatureRefresh'
import type { SkillSessionApi } from '@velaros-ai/capabilities/skills'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  AuthorOperationSelection,
  AuthorOperationCall,
  ConversationAuthorOperations,
} from './ConversationAuthorOperations'

export const featureCenterWorkflow: WorkflowProvider = ({ language }) => [
  {
    id: 'find-capability',
    stage: 'investigate',
    when:
      language === 'zh'
        ? '当前工具缺少能力、模块不可用，或任务需要另一种文件或服务支持。'
        : 'A needed capability or module is missing, or the task needs another file format or service.',
    use: { module: AgentFeatureCenterCapability.specifier, operation: 'search' },
    guidance:
      language === 'zh'
        ? '按任务搜索插件。用 request 申请启用插件，尊重拒绝。'
        : 'Search by task. Request disabled Features and respect declines.',
  },
]

export function createConversationFeatureCenter(options: {
  requestTool: TaskScheduler['requestTool']
  features: FeatureService
  locale: AppLocale
  sessionId: string
  confirm(message: string, signal: AbortSignal): Promise<boolean>
  refreshFeature(sessionId: string, target: ReadyFeature, signal: AbortSignal): Promise<void>
  status(sessionId: string, target: ReadyFeature): 'ready' | 'enabled' | 'next-run'
  skills(sessionId: string): SkillSessionApi
  operations?: ConversationAuthorOperations
  assertCurrent(): void
  signal: AbortSignal
}) {
  const access = new AgentFeatureAccess(options.features, options.locale, options.confirm)
  const authorCall = (call: OperationContext) => {
    options.assertCurrent()
    const signal = AbortSignal.any([call.signal, options.signal])
    signal.throwIfAborted()
    if (!options.operations)
      throw new AppError('UNAVAILABLE', 'Feature operation sandbox is unavailable')
    return {
      operations: options.operations,
      session: options.skills(call.invocation.sessionId),
      signal,
    }
  }
  return createCapabilityModule({
    surface: AgentFeatureCenterCapability,
    instanceId: options.sessionId,
    context: (call) => call,
    implementation: {
      listOperations: async (input: AuthorOperationSelection, call: OperationContext) => {
        const { operations, session, signal } = authorCall(call)
        return { operations: await operations.list(session, input, signal) }
      },
      invokeOperation: (input: AuthorOperationCall, call: OperationContext) => {
        const { operations, session, signal } = authorCall(call)
        return operations.invoke(session, input, signal)
      },
      search: (input: { query?: string; limit?: number }, call: OperationContext) => {
        options.assertCurrent()
        return access.search(
          input.query ?? '',
          input.limit ?? 8,
          AbortSignal.any([call.signal, options.signal]),
          (feature) => options.status(call.invocation.sessionId, feature)
        )
      },
      requestTool: async (input: { command: string; reason: string }, call: OperationContext) => {
        options.assertCurrent()
        if (call.invocation.sessionId !== options.sessionId)
          throw new AppError('PERMISSION', 'Tool setup requires the main session')
        const signal = AbortSignal.any([call.signal, options.signal])
        const result = await options.requestTool(
          input.command,
          input.reason,
          signal,
          call.recordEffect
        )
        signal.throwIfAborted()
        options.assertCurrent()
        return result
      },
      request: async (input: { id: string; reason: string }, call: OperationContext) => {
        options.assertCurrent()
        const signal = AbortSignal.any([call.signal, options.signal])
        const result = await access.request(input.id, input.reason, signal, call.recordEffect)
        options.assertCurrent()
        signal.throwIfAborted()
        if (result.status === 'declined') return result
        const id = call.invocation.sessionId
        const target = { id: result.id, generation: result.generation ?? null }
        await options.refreshFeature(id, target, signal)
        options.assertCurrent()
        signal.throwIfAborted()
        const status = options.status(id, target)
        if (status !== 'ready') return { ...target, status: 'next-run' }
        options.operations?.admit(options.skills(id), target)
        return { ...target, status }
      },
    },
  })
}
