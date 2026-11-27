import { createCapabilityModule } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { OperationContext, OperationModuleDefinition } from '@velaros-ai/velaros/kernel'
import type { MediaGenerationKind } from '@velaros-ai/velaros/model/contracts'

import {
  MaxMediaPrompts,
  MediaGenerationCapability,
} from '../../domain/rules/MediaGenerationCapability'
import type {
  ConversationMediaOutcome,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'

import type { ConversationMediaCatalog } from './ConversationMediaCatalog'

interface MediaInput {
  provider: string
  model: string
  prompts: readonly string[]
}

/** 模型只选择已配置的媒体端点并提交提示词。结果由会话运行时交付。 */
export function createConversationMediaModule({
  sessionId,
  catalog,
  generate,
  assertCurrent,
}: {
  sessionId: string
  catalog: ConversationMediaCatalog
  generate: NonNullable<ConversationWorkspaceOptions['generateMedia']>
  assertCurrent(): void
}): OperationModuleDefinition {
  const run = async (
    kind: MediaGenerationKind,
    input: MediaInput,
    call: OperationContext
  ): Promise<ConversationMediaOutcome[]> => {
    assertCurrent()
    const prompts = input.prompts.map((prompt) => prompt.trim())
    if (!prompts.length || prompts.length > MaxMediaPrompts || prompts.some((prompt) => !prompt))
      throw new AppError(
        'VALIDATION',
        `Provide 1–${MaxMediaPrompts} nonempty prompts, one per generated file.`
      )
    const generator = await catalog.resolve(
      { provider: input.provider, model: input.model, kind },
      call.signal
    )
    call.recordEffect('unknown')
    const results = await generate(generator, prompts, call.signal)
    if (results.some((result) => result.status === 'ready')) call.recordEffect('committed')
    return results
  }

  return createCapabilityModule({
    surface: MediaGenerationCapability,
    instanceId: sessionId,
    context: (call) => call,
    implementation: {
      listModels(call: OperationContext) {
        assertCurrent()
        call.recordEffect('none')
        return catalog.list(call.signal)
      },
      generateImage: (input: MediaInput, call: OperationContext) => run('image', input, call),
      generateVideo: (input: MediaInput, call: OperationContext) => run('video', input, call),
      generateAudio: (input: MediaInput, call: OperationContext) => run('audio', input, call),
    },
  })
}
