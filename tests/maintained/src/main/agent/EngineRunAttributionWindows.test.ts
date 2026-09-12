import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { BrowserWindow } from 'electron'

import type { EngineDriver } from '@agent-engines/main/runtime/EngineDriver'
import {
  EngineSessionLedger,
  type EngineTurnWalStore,
} from '@agent-engines/main/runtime/EngineSessionLedger'
import { EngineSessionService } from '@agent-engines/main/runtime/EngineSessionService'
import type { EngineStreamItem, EngineTurnRequest } from '@agent-engines/main/runtime/types'
import { EngineExecutionCoordinator } from '@agent-engines/main/chat/EngineExecutionCoordinator'

class MemoryWalStore implements EngineTurnWalStore {
  private readonly lines = new Map<string, string[]>()

  public async readLines(sessionId: string): Promise<string[]> {
    return [...(this.lines.get(sessionId) ?? [])]
  }

  public async appendLine(sessionId: string, line: string): Promise<void> {
    this.lines.set(sessionId, [...(this.lines.get(sessionId) ?? []), line.trim()])
  }

  public async replaceLines(sessionId: string, lines: readonly string[]): Promise<void> {
    this.lines.set(
      sessionId,
      lines.map((line) => line.trim())
    )
  }

  public async remove(sessionId: string): Promise<void> {
    this.lines.delete(sessionId)
  }
}

function createFakeDriver(
  startTurn: (request: EngineTurnRequest) => AsyncIterable<EngineStreamItem>
): EngineDriver {
  return {
    engineId: 'codex',
    startTurn,
    async approve() {},
    async cancel() {},
    async close() {},
    async *reattach() {},
  } as unknown as EngineDriver
}

void describe('external engine tool calls reported to the run attribution ledger', () => {
  void test('each engine tool call is an agent command window until it finishes or the turn ends', async () => {
    const windows: string[] = []
    const projectActivity = {
      activityFor: ({ projectRoot, sessionId }: { projectRoot: string; sessionId: string }) => ({
        beginCommand: () => {
          windows.push(`begin ${sessionId} ${projectRoot}`)
          return () => windows.push(`end ${sessionId}`)
        },
      }),
    }
    const driver = createFakeDriver(async function* (request) {
      await request.onEngineSessionId('native-thread')
      yield { seq: 1, type: 'tool-start', toolCallId: 'edit', toolName: 'apply_patch', args: {} }
      yield {
        seq: 2,
        type: 'tool-start',
        toolCallId: 'run',
        toolName: 'command_execution',
        args: {},
      }
      yield { seq: 3, type: 'tool-done', toolCallId: 'edit', result: {} }
      windows.push('edit done')
      // 这一轮在 run 还没报完就结束了：它的时间窗随这一轮一起关。
    })
    const coordinator = new EngineExecutionCoordinator(
      new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () => driver),
      () => true,
      () => ({ handleEvent() {}, handleExecutionState() {} }),
      undefined,
      projectActivity
    )

    await coordinator.run({} as BrowserWindow, {
      sessionId: 'engine-session',
      binding: { kind: 'engine', engineId: 'codex', workspaceRoot: '/project' },
      prompt: 'work',
      overrides: {},
      locale: 'en-US',
    })

    assert.deepEqual(windows, [
      'begin engine-session /project',
      'begin engine-session /project',
      'end engine-session',
      'edit done',
      'end engine-session',
    ])
  })
})
