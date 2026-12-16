/** 通过新会话自身的冻结前缀读取可见历史。 */
import { createCapabilityModule } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  OperationContext,
  OperationModuleDefinition,
  OperationSurface,
} from '@velaros-ai/velaros/kernel'

import type { ConversationForkHistoryPage } from '../../domain/types/ConversationHandoffTypes'

export const ConversationForkHistoryModuleId = 'velaros:branch-history'

/** 一页最多返回多少条；超出时静默收窄。 */
const MaxPageItems = 20

const Surface = {
  specifier: ConversationForkHistoryModuleId,
  namespace: 'branchHistory',
  revision: '1',
  methods: ['read'],
  declarations: `declare module '${ConversationForkHistoryModuleId}' {
    /** 分页读取当前分支继承的可见历史。beforeIndex 传上次返回值，null 表示已读完。 */
    export function read(input: { beforeIndex?: number; count?: number }): Promise<{
      messages: { role: string; text: string }[];
      beforeIndex: number | null;
    }>
  }`,
  template: `import { read } from '${ConversationForkHistoryModuleId}'\nconst page = await read({})`,
  operations: {
    read: {
      summary: '分页读取当前会话分支截至分叉点的可见聊天正文。',
      input: {
        type: 'object',
        properties: {
          beforeIndex: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
          count: { type: 'integer', minimum: 1 },
        },
        additionalProperties: false,
      },
      output: { type: 'object', additionalProperties: true },
      effects: 'none',
      allowedModes: ['execute', 'observe'],
      hasInput: true,
    },
  },
} satisfies OperationSurface

export function createConversationForkHistoryModule(
  sessionId: string,
  prefixEnd: number,
  read: ReadConversationForkHistory
): OperationModuleDefinition {
  return createCapabilityModule({
    surface: Surface,
    instanceId: sessionId,
    context: (call) => call,
    implementation: {
      read(
        input: { beforeIndex?: number; count?: number },
        call: OperationContext
      ): Promise<ConversationForkHistoryPage> {
        if (call.invocation.sessionId !== sessionId)
          throw new AppError('PERMISSION', 'Inherited history belongs to the current chat.')
        call.recordEffect('none')
        // 一页条数超过上限时静默收窄，不回错误；多要的部分按 beforeIndex 继续翻。
        return read(
          sessionId,
          Math.min(input.beforeIndex ?? prefixEnd, prefixEnd),
          Math.min(input.count ?? MaxPageItems, MaxPageItems),
          call.signal
        )
      },
    },
  })
}

export type ReadConversationForkHistory = (
  sessionId: string,
  beforeIndex: number,
  count: number,
  signal: AbortSignal
) => Promise<ConversationForkHistoryPage>
