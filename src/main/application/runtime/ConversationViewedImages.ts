import { Log } from '@velaros-ai/velaros/core'
import type { OperationContext, OperationModuleDefinition } from '@velaros-ai/velaros/kernel'

import type { ConversationWorkspaceOptions } from '../../domain/types/ConversationTypes'

type AttachedImage = Parameters<OperationContext['attach']>[0]

/** 仅旁路展示已交给内核的图片。后台观察、子会话和用户原始输入不推送到主聊天。 */
export function withViewedImages(
  module: OperationModuleDefinition,
  {
    sessionId,
    showViewedImages,
  }: Pick<ConversationWorkspaceOptions, 'sessionId' | 'showViewedImages'>
): OperationModuleDefinition {
  if (!showViewedImages) return module

  const operations = Object.entries(module.operations).map(([name, operation]) => {
    const run = async (input: unknown, call: OperationContext): Promise<unknown> => {
      if (call.invocation.sessionId !== sessionId || call.invocation.mode === 'observe')
        return operation.run(input, call)

      const images: AttachedImage[] = []
      const result = await operation.run(input, {
        ...call,
        attach(image) {
          call.attach(image)
          if (image.origin !== 'user') images.push(image)
        },
      })
      if (images.length && !call.signal.aborted) {
        try {
          await showViewedImages(images, call.signal)
        } catch (error) {
          Log.tag('ConversationMedia').caught('图片预览未送达', error)
        }
      }
      return result
    }
    return [name, { ...operation, run }] as const
  })
  return { ...module, operations: Object.fromEntries(operations) }
}
