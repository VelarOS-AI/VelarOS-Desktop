import {
  extractSerializationHintsFromToolInput,
  serializeToolResultForModel,
} from '@velaros/core/utils/toolResultSerialization'

class ToolResults {
  /**
   * 序列化工具结果供模型消费。
   *
   * 传入 toolInput 后，会提取 maxChars / maxBytes（velaros_workspace_read 等）或 maxOutputChars（run_command 类）
   * 作为序列化提示，动态放大内容上限，避免工具明确声明可返回大内容时被二次截断。
   */
  public serializeForModel(result: unknown, toolInput?: unknown): string {
    return serializeToolResultForModel(
      result,
      extractSerializationHintsFromToolInput(toolInput) || undefined
    )
  }
}

const agentToolResultHelper = new ToolResults()

export { agentToolResultHelper, ToolResults }
export { ToolResults as AgentToolResultHelper }
