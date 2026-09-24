import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import { single } from '../../../main/platform/adapters/ipc/schemaPrimitives'

export const AgentEngineProbeRequestSchema = z.looseObject({
  engineId: z.enum(['claude-code', 'codex']),
})

export const EngineIpcRequestArgSchemas = {
  [IpcChannel.AgentEngine_Probe]: single(AgentEngineProbeRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
