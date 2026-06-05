import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface HostExecutionSandboxCreateInput {
  sessionId: string
  ownerExecutionId: string
  ownerAgentId?: Nullable<string>
  ownerTaskId?: Nullable<string>
  parentSandboxId?: Nullable<string>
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
 * Per-agent execution scratch root for host/system commands.
 *
 * This is isolation by cwd and lifecycle, not an OS/container security boundary.
 * Workspace mutations still use the workspace sandbox/writeback pipeline.
 */
class HostExecutionSandboxService {
  public async createSandbox(
    input: HostExecutionSandboxCreateInput
  ): Promise<HostExecutionSandbox> {
    const id = `host-sandbox-${randomUUID()}`
    const root = await mkdtemp(join(tmpdir(), 'velaros-host-sandbox-'))

    return {
      id,
      root,
      sessionId: input.sessionId,
      ownerExecutionId: input.ownerExecutionId,
      ownerAgentId: input.ownerAgentId ?? null,
      ownerTaskId: input.ownerTaskId ?? null,
      parentSandboxId: input.parentSandboxId ?? null,
      createdAt: Date.now(),
    }
  }

  public async cleanupSandbox(sandbox: HostExecutionSandbox): Promise<void> {
    await rm(sandbox.root, { recursive: true, force: true }).catch(() => undefined)
  }
}

export { HostExecutionSandboxService }
export type { HostExecutionSandbox, HostExecutionSandboxCreateInput }
