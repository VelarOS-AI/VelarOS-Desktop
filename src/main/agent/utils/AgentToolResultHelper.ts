import {
  serializeToolResultForModel,
  type SerializationHints,
} from '../../../shared/utils/toolResultSerialization'

class AgentToolResultHelper {
  /**
   * 序列化工具结果供模型消费。
   *
   * 传入 toolInput 后，会提取 maxChars（read_file 类）或 maxOutputChars（run_command 类）
   * 作为序列化提示，动态放大内容上限，避免工具明确声明可返回大内容时被二次截断。
   */
  serializeForModel(result: unknown, toolInput?: unknown): string {
    let hints: SerializationHints | undefined
    if (toolInput && typeof toolInput === 'object' && !Array.isArray(toolInput)) {
      const input = toolInput as Record<string, unknown>
      const maxChars =
        typeof input['maxChars'] === 'number'
          ? input['maxChars']
          : typeof input['maxOutputChars'] === 'number'
            ? input['maxOutputChars']
            : undefined
      if (maxChars !== undefined) {
        hints = { maxContentChars: maxChars }
      }
    }
    return serializeToolResultForModel(result, hints)
  }
}

const agentToolResultHelper = new AgentToolResultHelper()

export { AgentToolResultHelper, agentToolResultHelper }
