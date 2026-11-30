import type { WorkflowProvider } from '@velaros-ai/velaros'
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

/** 首帧可直接选用媒体端点，生成时仍由相同目录重新核对可用性。 */
export function createConversationMediaWorkflow(
  catalog: ConversationMediaCatalog
): WorkflowProvider {
  let discovered: Awaited<ReturnType<ConversationMediaCatalog['list']>> | undefined
  return async ({ audience, language }, signal) => {
    if (audience !== 'main') return []
    // 运行期复用同一份目录，真正生成时仍会核对所选端点及能力。
    const models = discovered ?? (await catalog.list(signal))
    signal.throwIfAborted()
    discovered = models
    return [
      ['image', 'generateImage', '图片', 'images'],
      ['video', 'generateVideo', '视频', 'video'],
      ['audio', 'generateAudio', '音频', 'audio'],
    ].map(([kind, operation, zh, en]) => ({
      id: kind,
      stage: 'execute',
      when: language === 'zh' ? `用户需要生成${zh}` : `The user wants to generate ${en}`,
      use: { module: MediaGenerationCapability.specifier, operation },
      guidance:
        language === 'zh'
          ? '把资源的 provider 和 model 与每份成品一条的 prompts 一起传入。'
          : 'Pass the resource provider and model with one prompts entry per deliverable.',
      resources: models
        .filter((model) => model.kind === kind)
        .map((model, index) => ({
          id: `${model.provider}/${model.model}`,
          summary: model.label,
          default: index === 0,
          input: { provider: model.provider, model: model.model },
        })),
    }))
  }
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
