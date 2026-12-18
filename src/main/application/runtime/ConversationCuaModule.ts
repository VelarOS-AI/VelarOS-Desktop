import { createCapabilityModule } from '@velaros-ai/velaros'
import type { OperationContext, OperationModuleDefinition } from '@velaros-ai/velaros/kernel'

import { CuaCapability } from '../../domain/rules/CuaCapability'
import type { CuaPort } from '../../domain/types/CuaTypes'

/** MCP 的结构化数据作为结果，图像在同次调用的附件通道单独交给模型。 */
export function createConversationCuaModule(port: CuaPort): OperationModuleDefinition {
  const implementation = Object.fromEntries(
    Object.entries(CuaCapability.operations).map(([name, descriptor]) => {
      const invoke = async (input: Record<string, unknown>, call: OperationContext) => {
        const { data, images } = await port.call(name, input, call.signal)
        call.signal.throwIfAborted()
        for (const image of images) call.attach({ type: 'image-data', ...image, label: name })
        return data
      }
      return [name, descriptor.hasInput ? invoke : (call: OperationContext) => invoke({}, call)]
    })
  )
  return createCapabilityModule({
    surface: CuaCapability,
    implementation,
    instanceId: 'desktop',
    context: (call) => call,
  })
}
