import '../../setup/bunExtensions'

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/core/types'

import {
  WorkspaceKernelRegistry,
  WorkspaceRootService,
  WorkspaceTransactionPreviewCache,
} from '../../../src/main/workspace/domain'
import { WorkspacePaths } from '../../../src/main/workspace/Paths'
import { CommandHelper } from '../../../src/main/workspace/storage/commands/Helpers'
import { CommandRunner } from '../../../src/main/workspace/storage/commands/Runner'
import { CommandVerification } from '../../../src/main/workspace/storage/commands/Verification'

describe('WorkspaceKernelRegistry file change events', () => {
  test('emits a workspace files changed event immediately after applyEdit', async () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-workspace-apply-event-'))
    const sessionId = 'session-apply-event'
    writeFileSync(join(root, 'src.ts'), 'export const value = 1\n')

    const rootService = new WorkspaceRootService()
    rootService.addRoot(sessionId, root)
    const workspacePaths = new WorkspacePaths(rootService)
    const commandRunner = new CommandRunner(
      new CommandHelper(),
      workspacePaths,
      new CommandVerification()
    )
    const events: SystemWorkspaceFilesChangedEvent[] = []
    const registry = new WorkspaceKernelRegistry(
      workspacePaths,
      commandRunner,
      Log.tag('WorkspaceKernelRegistryFileChangeEvent.test'),
      new WorkspaceTransactionPreviewCache(),
      async () => undefined,
      'metadata',
      undefined,
      () => rootService.getCurrentSessionId(),
      (event) => events.push(event)
    )

    await rootService.runWithSessionContext(sessionId, async () => {
      const kernel = await registry.getOrCreate(root)
      const tx = await kernel.prepareEdit({
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src.ts',
              oldText: 'value = 1',
              newText: 'value = 2',
            },
          },
        ],
      })

      await kernel.applyEdit({ transactionId: tx.transactionId })
    })

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      kind: 'velaros.systemWorkspaceFilesChanged',
      rootPath: root,
      paths: ['src.ts'],
      sessionIds: [sessionId],
      source: 'file-change-transaction',
    })
    expect(events[0]?.changedAt).toBeGreaterThan(0)
  })

  test('tracks newly created files only inside a Workbench agent surface', async () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-workspace-auto-track-'))
    const sessionId = 'session-auto-track'
    const rootService = new WorkspaceRootService()
    rootService.addRoot(sessionId, root)
    const workspacePaths = new WorkspacePaths(rootService)
    const commandRunner = new CommandRunner(
      new CommandHelper(),
      workspacePaths,
      new CommandVerification()
    )
    const trackedPaths: string[] = []
    const registry = new WorkspaceKernelRegistry(
      workspacePaths,
      commandRunner,
      Log.tag('WorkspaceKernelRegistryAutoTrack.test'),
      new WorkspaceTransactionPreviewCache(),
      async (_rootPath, paths) => {
        trackedPaths.push(...paths)
      },
      'metadata',
      undefined,
      () => rootService.getCurrentSessionId(),
      undefined,
      () => rootService.getCurrentAgentSurfaceId() === 'workbench-ai'
    )

    const createFile = async (path: string): Promise<void> => {
      const kernel = await registry.getOrCreate(root)
      const tx = await kernel.prepareEdit({
        operations: [
          {
            operation: { type: 'create_file', path, content: path, overwrite: false },
          },
        ],
      })
      await kernel.applyEdit({ transactionId: tx.transactionId })
    }

    await rootService.runWithSessionContext(sessionId, () => {
      rootService.bindCurrentAgentSurface('chat')
      return createFile('chat.txt')
    })
    expect(trackedPaths).toEqual([])

    await rootService.runWithSessionContext(sessionId, () => {
      rootService.bindCurrentAgentSurface('workbench-ai')
      return createFile('workbench.txt')
    })
    expect(trackedPaths).toEqual(['workbench.txt'])
  })
})
