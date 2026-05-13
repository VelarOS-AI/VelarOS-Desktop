import {
  serializeToolResultForModel,
  type SerializationHints,
} from '@velaros/core/utils/toolResultSerialization'

class ToolResults {
  /**
   * 序列化工具结果供模型消费。
   *
   * 传入 toolInput 后，会提取 maxChars / maxBytes（velaros_workspace_read 等）或 maxOutputChars（run_command 类）
   * 作为序列化提示，动态放大内容上限，避免工具明确声明可返回大内容时被二次截断。
   */
  serializeForModel(result: unknown, toolInput?: unknown): string {
    let hints: SerializationHints | undefined
    if (toolInput && typeof toolInput === 'object' && !Array.isArray(toolInput)) {
      const input = toolInput as Record<string, unknown>
      const maxChars =
        typeof input['maxChars'] === 'number'
          ? input['maxChars']
          : typeof input['maxBytes'] === 'number'
            ? input['maxBytes']
            : typeof input['maxOutputChars'] === 'number'
              ? input['maxOutputChars']
              : undefined
      if (maxChars !== undefined) {
        hints = { maxChars }
      }
    }
    return serializeToolResultForModel(result, hints)
  }
}

const agentToolResultHelper = new ToolResults()

export { ToolResults, agentToolResultHelper }
export { ToolResults as AgentToolResultHelper }
