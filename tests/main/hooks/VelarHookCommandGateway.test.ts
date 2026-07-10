import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import type { VelarHookCommand } from '@velaros/core/types'

import { VelarHookCommandGateway } from '../../../src/main/hooks/VelarHookCommandGateway'
import { VelarHookRuntime } from '../../../src/main/hooks/VelarHookRuntime'

function createGateway(
  onStartWorkbenchSession: (
    command: Extract<VelarHookCommand, { kind: 'start_workbench_session' }>
  ) => Promise<Record<string, unknown>>
): VelarHookCommandGateway {
  const empty = async (): Promise<Record<string, unknown>> => ({})
  return new VelarHookCommandGateway(new VelarHookRuntime(), {
    sendTask: empty,
    startWorkbenchSession: onStartWorkbenchSession,
    abortSession: empty,
    provideGuidance: empty,
    getStatus: empty,
    getTranscript: empty,
    getDebug: empty,
    resolveConfirmation: empty,
    getRuntimeStatus: empty,
    waitForIdle: empty,
    listSessions: empty,
    resolveSessionId: async (sessionId) => ({ sessionId, found: false }),
  })
}

describe('VelarHookCommandGateway Workbench sessions', () => {
  test('materializes a member session id and returns it to the caller', async () => {
    let dispatchedSessionId = ''
    const gateway = createGateway(async (command) => {
      dispatchedSessionId = command.sessionId ?? ''
      return {
        accepted: true,
        sessionId: dispatchedSessionId,
        projectRoot: command.projectRoot,
      }
    })

    const result = await gateway.execute({
      kind: 'start_workbench_session',
      projectRoot: '/workspace/project',
      message: 'Run the Workbench smoke test',
    })

    expect(result.ok).toBe(true)
    expect(result.kind).toBe('start_workbench_session')
    expect(dispatchedSessionId).toStartWith('session-hook-')
    expect(result.data?.sessionId).toBe(dispatchedSessionId)
    expect(result.data?.projectRoot).toBe('/workspace/project')
  })

  test('rejects a Workbench session without a project root', async () => {
    const gateway = createGateway(async () => ({ accepted: true }))

    const result = await gateway.execute({
      kind: 'start_workbench_session',
      projectRoot: '  ',
      message: 'test',
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('rejected')
    expect(result.error?.code).toBe('INVALID_PROJECT_ROOT')
  })

  test('rejects unsupported session catalog surfaces', async () => {
    const gateway = createGateway(async () => ({ accepted: true }))

    const result = await gateway.execute({
      kind: 'list_sessions',
      surface: 'browser',
    } as unknown as VelarHookCommand)

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('INVALID_SURFACE')
  })
})
