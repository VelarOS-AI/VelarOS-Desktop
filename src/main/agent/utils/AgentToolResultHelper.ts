import { serializeToolResultForModel } from '../../../shared/utils/toolResultSerialization'

class AgentToolResultHelper {
  serializeForModel(result: unknown): string {
    return serializeToolResultForModel(result)
  }
}

const agentToolResultHelper = new AgentToolResultHelper()

export { AgentToolResultHelper, agentToolResultHelper }
