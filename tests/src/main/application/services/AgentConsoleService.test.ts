import { test } from 'bun:test'
import { consoleContracts } from '@velaros-ai/engineering/hostContracts'
import { createAgentConsoleModule } from '../../../../../src/main/application/services/AgentConsoleService'

consoleContracts(test, 'desktop', createAgentConsoleModule)
