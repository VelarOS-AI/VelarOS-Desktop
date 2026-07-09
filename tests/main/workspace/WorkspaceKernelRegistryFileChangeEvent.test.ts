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
})
