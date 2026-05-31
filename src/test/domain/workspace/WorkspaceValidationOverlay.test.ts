/**
 * @test-meta
 * title: 工作区校验覆盖层
 * summary: 领域 · 工作区：验证工作区校验覆盖层的核心行为与回归场景。
 * area: domain
 */
import '../../../../packages/core/src/extensions'

import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createWorkspace } from '../../../../packages/workspace/src/core/workspace'
import { toErrorObject } from '../../../../packages/workspace/src/errors'
import { validationPlugin } from '../../../../packages/workspace/src/plugins/validation'

async function withTempWorkspace<T>(fn: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-validation-'))
  try {
    return await fn(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

test('validate checks transaction staged content before apply', async () => {
  await withTempWorkspace(async (rootPath) => {
    await writeFile(join(rootPath, 'config.json'), '{"ok":true}\n')
    const workspace = await createWorkspace({ root: rootPath })

    const tx = await workspace.prepareEdit({
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: 'true',
            newText: '}',
          },
        },
      ],
    })

    const validation = await workspace.validate({ transactionId: tx.transactionId })

    assert.equal(validation.ok, false)
    assert.ok(validation.diagnostics.some((diagnostic) => diagnostic.source === 'core.json'))
    assert.equal(await readFile(join(rootPath, 'config.json'), 'utf8'), '{"ok":true}\n')
  })
})

test('validate replays multiple staged patches for the same file in order', async () => {
  await withTempWorkspace(async (rootPath) => {
    await writeFile(join(rootPath, 'notes.txt'), 'a\n')
    const workspace = await createWorkspace({ root: rootPath })

    const tx = await workspace.prepareEdit({
      operations: [
        { operation: { type: 'append_text', path: 'notes.txt', text: 'b\n' } },
        { operation: { type: 'append_text', path: 'notes.txt', text: 'c\n' } },
      ],
    })

    const validation = await workspace.validate({
      transactionId: tx.transactionId,
      postconditions: [{ type: 'must_contain', value: 'a\nb\nc\n' }],
    })

    assert.equal(validation.ok, true)
    assert.equal(await readFile(join(rootPath, 'notes.txt'), 'utf8'), 'a\n')
  })
})

test('amendEdit repairs one or more staged points without rebuilding the transaction', async () => {
  await withTempWorkspace(async (rootPath) => {
    await writeFile(join(rootPath, 'config.json'), '{"ok":true,"name":"old"}\n')
    const workspace = await createWorkspace({ root: rootPath })

    const tx = await workspace.prepareEdit({
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: 'true',
            newText: '}',
          },
        },
      ],
    })

    assert.equal((await workspace.validate({ transactionId: tx.transactionId })).ok, false)

    const amended = await workspace.amendEdit({
      transactionId: tx.transactionId,
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: '"ok":}',
            newText: '"ok":false',
          },
        },
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: '"name":"old"',
            newText: '"name":"new"',
          },
        },
      ],
    })

    assert.equal(amended.transactionId, tx.transactionId)
    assert.equal((await workspace.validate({ transactionId: tx.transactionId })).ok, true)

    await workspace.applyEdit({ transactionId: tx.transactionId })
    assert.equal(
      await readFile(join(rootPath, 'config.json'), 'utf8'),
      '{"ok":false,"name":"new"}\n'
    )
  })
})

test('fixTransaction applies registered overlay fixer as an amendment', async () => {
  await withTempWorkspace(async (rootPath) => {
    await writeFile(join(rootPath, 'config.json'), '{"ok":true}\n')
    const workspace = await createWorkspace({
      root: rootPath,
      plugins: [validationPlugin({ prettier: true })],
      providers: {
        command: {
          run(input) {
            if (input.args?.includes('--stdin-filepath')) {
              return {
                exitCode: 0,
                stdout: '{\n  "ok": false\n}\n',
                stderr: '',
              }
            }
            return {
              exitCode: 0,
              stdout: '',
              stderr: '',
            }
          },
        },
      },
    })

    const tx = await workspace.prepareEdit({
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: 'true',
            newText: 'false',
          },
        },
      ],
    })

    const fix = await workspace.fixTransaction({
      transactionId: tx.transactionId,
      checks: ['external.prettier'],
    })

    assert.equal(fix.changed, true)
    assert.deepEqual(fix.changedFiles, ['config.json'])

    await workspace.applyEdit({ transactionId: tx.transactionId })
    assert.equal(await readFile(join(rootPath, 'config.json'), 'utf8'), '{\n  "ok": false\n}\n')
  })
})

test('fixTransaction reports fixer failures as diagnostics instead of null', async () => {
  await withTempWorkspace(async (rootPath) => {
    await writeFile(join(rootPath, 'config.json'), '{"ok":true}\n')
    const workspace = await createWorkspace({
      root: rootPath,
      plugins: [
        {
          name: 'throwing-fixer',
          version: '0.0.0',
          setup(ctx) {
            ctx.registerFixer({
              id: 'test.throwing-fixer',
              canFix: () => true,
              fix: () => {
                throw new Error('formatter exploded')
              },
            })
          },
        },
      ],
    })

    const tx = await workspace.prepareEdit({
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'config.json',
            oldText: 'true',
            newText: 'false',
          },
        },
      ],
    })

    const fix = await workspace.fixTransaction({
      transactionId: tx.transactionId,
      checks: ['test.throwing-fixer'],
    })

    assert.equal(fix.ok, false)
    assert.equal(fix.changed, false)
    assert.equal(fix.diagnostics.length, 1)
    assert.match(fix.diagnostics[0]?.message ?? '', /formatter exploded/)
    assert.deepEqual(
      (fix.diagnostics[0]?.data as Record<string, unknown>).message,
      'formatter exploded'
    )
  })
})

test('toErrorObject turns null into a model-visible error object', () => {
  const error = toErrorObject(null)
  assert.equal(error.name, 'NullError')
  assert.match(String(error.message), /null/)
})
