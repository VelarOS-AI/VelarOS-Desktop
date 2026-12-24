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
        ? '用任务关键词搜索 Feature 中心。ready 可直接使用；对匹配的 available 或 disabled 条目调用 request，写明本次用途。等用户批准并返回 ready 后继续原任务。用户拒绝后尊重选择。'
        : 'Search the Feature center using task keywords. Use a ready match directly. For an available or disabled match, call request with the task-specific reason. Continue when ready and respect a decline.',
  },
]

export function createConversationFeatureCenter(options: {
  features: FeatureService
  locale: AppLocale
  sessionId: string
  confirm(message: string, signal: AbortSignal): Promise<boolean>
  refreshFeature(sessionId: string, target: ReadyFeature, signal: AbortSignal): Promise<void>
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
          AbortSignal.any([call.signal, options.signal])
        )
      },
      request: async (input: { id: string; reason: string }, call: OperationContext) => {
        options.assertCurrent()
        const signal = AbortSignal.any([call.signal, options.signal])
        const result = await access.request(input.id, input.reason, signal, call.recordEffect)
        options.assertCurrent()
        signal.throwIfAborted()
        if (result.status === 'ready') {
          const target = { id: result.id, generation: result.generation ?? null }
          await options.refreshFeature(call.invocation.sessionId, target, signal)
          options.assertCurrent()
          signal.throwIfAborted()
          options.operations?.admit(options.skills(call.invocation.sessionId), target)
        }
        return result
      },
    },
  })
}
