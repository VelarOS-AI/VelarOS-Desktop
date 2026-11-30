// 按真实执行会话解析长期记忆，回执保留提供方的实际状态。
import type { MemoryInput, MemoryReference, MemoryWriteReceipt } from '@velaros/ipc'

import { createCapabilityModule } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  OperationContext,
  OperationModuleDefinition,
  OperationSurface,
} from '@velaros-ai/velaros/kernel'

import { LongTermMemoryModuleId } from '../../domain/rules/MemoryEntryRules'
import type { MemoryBinding } from '../../domain/types/MemoryTypes'

const ReferenceInput = {
  type: 'object',
  properties: {
    source: { type: 'string', minLength: 1 },
    id: { type: 'string', minLength: 1, maxLength: 200 },
  },
  required: ['source', 'id'],
  additionalProperties: false,
} as const

const ResultOutput = { type: 'object', additionalProperties: true } as const

const MemoryDeclarations = `declare module '${LongTermMemoryModuleId}' {
  export interface Reference { source: string; id: string }
  export interface Record { reference: Reference; title: string; content: string; description: string; tags: readonly string[] }
  export interface ReadResult { provider: 'local' | 'mem0'; source: string; status: 'completed' | 'skipped'; records: readonly Record[]; failureCode?: string }
  export interface Receipt { provider: 'local' | 'mem0'; source: string; status: 'accepted' | 'processing' | 'completed' | 'failed' | 'unknown' | 'not-saved'; references: readonly Reference[]; event?: Reference; removed?: boolean; failureCode?: string }
  /** 根据缺失的信息按主题检索当前作用域的长期记忆；skipped 表示本次读取失败并跳过。 */
  export function recall(input: { query: string }): Promise<ReadResult>
  /** 写入可复用事实或经验。只有 completed 才可说明已保存；其他状态按实际回执处理。 */
  export function remember(input: { content: string; title?: string; description?: string; tags?: readonly string[]; type?: 'user' | 'feedback' | 'work' | 'reference' }): Promise<Receipt>
  /** 删除此前返回的同来源条目；必须保留原始 source 和 id。 */
  export function remove(reference: Reference): Promise<Receipt>
  /** 仅查询当前云端绑定已受理的原事件；本地提供方不支持时返回 UNAVAILABLE。 */
  export function status(event: Reference): Promise<Receipt>
}
`

export function createMemoryModule(
  instanceId: string,
  resolveMemory: (sessionId: string) => MemoryBinding | undefined
): OperationModuleDefinition {
  const requireMemory = (call: OperationContext): MemoryBinding => {
    const memory = resolveMemory(call.invocation.sessionId)
    if (!memory)
      throw new AppError('UNAVAILABLE', 'Long-term memory is unavailable for this execution.')
    return memory
  }
  const surface: OperationSurface = {
    specifier: LongTermMemoryModuleId,
    namespace: 'longTermMemory',
    revision: '1',
    methods: ['recall', 'remember', 'remove', 'status'],
    declarations: MemoryDeclarations,
    template: `import { output } from 'velaros';
import { recall, remember } from '${LongTermMemoryModuleId}';

async function readPreference(query) {
  output(await recall({ query }));
}

async function rememberPreference(title, content) {
  // completed 表示已保存。accepted / processing 的云端回执可凭原 event 查询。
  output(await remember({ title, content, type: 'user' }));
}`,
    operations: {
      recall: {
        summary: '按主题读取当前作用域在选定提供方中的长期记忆；失败跳过。',
        input: {
          type: 'object',
          properties: { query: { type: 'string', minLength: 1, maxLength: 2000 } },
          required: ['query'],
          additionalProperties: false,
        },
        output: ResultOutput,
        effects: 'none',
        allowedModes: ['execute', 'observe'],
        hasInput: true,
      },
      remember: {
        summary: '在当前作用域保存可复用的事实或经验。',
        input: {
          type: 'object',
          properties: {
            content: { type: 'string', minLength: 1, maxLength: 20000 },
            title: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string', maxLength: 200 },
            tags: { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 8 },
            type: { enum: ['user', 'feedback', 'work', 'reference'] },
          },
          required: ['content'],
          additionalProperties: false,
        },
        output: ResultOutput,
        effects: 'write',
        allowedModes: ['execute'],
        hasInput: true,
      },
      remove: {
        summary: '使用条目的原始引用删除当前作用域内的记忆。',
        input: ReferenceInput,
        output: ResultOutput,
        effects: 'write',
        allowedModes: ['execute'],
        hasInput: true,
      },
      status: {
        summary: '查询本轮云端已受理的原事件状态；本地提供方不支持，不重复写入或自动轮询。',
        input: ReferenceInput,
        output: ResultOutput,
        effects: 'none',
        allowedModes: ['execute', 'observe'],
        hasInput: true,
      },
    },
  }
  return createCapabilityModule({
    surface,
    instanceId,
    context: (call) => call,
    implementation: {
      async recall(input: { query: string }, call: OperationContext) {
        call.recordEffect('none')
        return requireMemory(call).recall(input.query, call.signal)
      },
      async remember(input: MemoryInput, call: OperationContext): Promise<MemoryWriteReceipt> {
        const binding = requireMemory(call)
        call.recordEffect('unknown')
        const receipt = await binding.remember(
          { ...input, origin: { sessionId: call.invocation.sessionId } },
          call.signal
        )
        recordWriteEffect(call, receipt)
        return receipt
      },
      async remove(
        reference: MemoryReference,
        call: OperationContext
      ): Promise<MemoryWriteReceipt> {
        const binding = requireMemory(call)
        call.recordEffect('unknown')
        const receipt = await binding.remove(reference, call.signal)
        recordWriteEffect(call, receipt)
        return receipt
      },
      async status(event: MemoryReference, call: OperationContext): Promise<MemoryWriteReceipt> {
        call.recordEffect('none')
        const binding = requireMemory(call)
        if (binding.provider !== 'mem0' || !binding.status)
          throw new AppError(
            'UNAVAILABLE',
            'The selected memory provider does not support event status.'
          )
        return binding.status(event, call.signal)
      },
    },
  })
}

function recordWriteEffect(call: OperationContext, receipt: MemoryWriteReceipt): void {
  if (receipt.status === 'completed')
    call.recordEffect(receipt.removed === false ? 'none' : 'committed')
  else if (receipt.status === 'not-saved') call.recordEffect('none')
}
