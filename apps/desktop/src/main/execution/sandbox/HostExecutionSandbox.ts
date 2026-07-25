import { randomUUID } from 'node:crypto'

import { toNullable } from '@velaros-ai/core'

import { createTempScratchDir, removeTempScratchDir } from '../../storage/core/TempScratch'

interface HostExecutionSandboxCreateInput {
  sessionId: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

interface HostExecutionSandbox {
  id: string
  root: string
  sessionId: string
  ownerExecutionId: string
  ownerAgentId: Nullable<string>
  ownerTaskId: Nullable<string>
  parentSandboxId: Nullable<string>
  createdAt: number
}

/**
 * 为 host/system command 提供按执行生命周期回收的临时工作目录。
 *
 * 这里只隔离 cwd 和生命周期，不提供 OS/container 级安全边界。
 * 工作区写入仍必须走 workspace sandbox/writeback 管线。
 */
class HostExecutionSandboxService {
  public async createSandbox(
    input: HostExecutionSandboxCreateInput
  ): Promise<HostExecutionSandbox> {
    const id = `host-sandbox-${randomUUID()}`
    const root = await createTempScratchDir('velaros-host-sandbox-')

    return {
      id,
      root,
      sessionId: input.sessionId,
      ownerExecutionId: input.ownerExecutionId,
      ownerAgentId: toNullable(input.ownerAgentId),
      ownerTaskId: toNullable(input.ownerTaskId),
      parentSandboxId: toNullable(input.parentSandboxId),
      createdAt: Date.now(),
    }
  }

  public async cleanupSandbox(sandbox: HostExecutionSandbox): Promise<void> {
    await removeTempScratchDir(sandbox.root)
  }
}

export { HostExecutionSandboxService }
export type { HostExecutionSandbox, HostExecutionSandboxCreateInput }
