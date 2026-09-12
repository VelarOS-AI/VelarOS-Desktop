import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { Log } from '@velaros-ai/core'

import { ProjectKernelRegistry } from '@mods/project/main/domain/KernelRegistry'
import { WorkspaceTransactionPreviewCache } from '@mods/project/main/domain/PreviewCache'
import { WorkspaceRunAttribution } from '@mods/project/main/snapshot/WorkspaceRunAttribution'

const cleanupRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true }))
  )
})

async function createRegistry() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-kernel-attribution-'))
  cleanupRoots.push(root)
  await writeFile(join(root, 'existing.txt'), 'before\n')
  // 没有文件监听：只看内核报的写入与改动时刻。
  const attribution = new WorkspaceRunAttribution(null)
  const registry = new ProjectKernelRegistry(
    { assertPathIsModelVisible: () => undefined } as never,
    // 内核新建文件后会探一下是不是 git 仓库：这里不是。
    {
      runCommand: async () => ({
        exitCode: 128,
        stdout: '',
        stderr: 'not a git repository',
        durationMs: 0,
        timedOut: false,
      }),
    } as never,
    Log.tag('KernelRunAttributionHooks.test'),
    new WorkspaceTransactionPreviewCache(),
    async () => undefined,
    'metadata',
    undefined,
    () => 'session-a',
    undefined,
    () => false,
    attribution
  )
  const run = { workspaceRoot: root, sessionId: 'session-a', recordId: 'run-1' }
  await attribution.begin(run)
  const kernel = await registry.getOrCreate(root)
  const write = async (path: string, content: string): Promise<void> => {
    const tx = await kernel.prepareEdit({
      operations: [{ operation: { type: 'create_file', path, content, overwrite: true } }],
    })
    await kernel.applyEdit({ transactionId: tx.transactionId })
  }
  return { attribution, kernel, root, run, write }
}

void describe('kernel writes reported to the run attribution ledger', () => {
  void test('the agent’s kernel writes count as its changes', async () => {
    const { attribution, run, write } = await createRegistry()
    await write('existing.txt', 'after\n')
    await write('created.txt', 'new\n')

    const result = await attribution.resolve(
      run,
      [
        { path: 'existing.txt', status: 'modified' },
        { path: 'created.txt', status: 'added' },
      ],
      { final: true }
    )
    assert.deepEqual(Object.fromEntries(result!.origins), {
      'existing.txt': 'agent',
      'created.txt': 'agent',
    })
    assert.equal(result!.basis, 'unwatched')
  })

  void test('kernel writes inside a user mutation (undo / redo from the card) are not the agent’s', async () => {
    const { attribution, root, run, write } = await createRegistry()
    await attribution.runUserMutation({ workspaceRoot: root, paths: ['existing.txt'] }, () =>
      write('existing.txt', 'undone by the user\n')
    )

    const result = await attribution.resolve(run, [{ path: 'existing.txt', status: 'modified' }], {
      final: true,
    })
    assert.deepEqual(Object.fromEntries(result!.origins), {})
  })
})
