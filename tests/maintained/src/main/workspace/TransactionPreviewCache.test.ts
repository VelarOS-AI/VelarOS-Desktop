import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { createProjectSpace } from '@velaros-ai/project/composition'

import { WorkspaceTransactionPreviewCache } from '@mods/project/main/domain/PreviewCache'

const cleanupRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true }))
  )
})

async function createKernel(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-preview-cache-'))
  cleanupRoots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await writeFile(join(root, path), content)
  }
  const { kernel } = await createProjectSpace({ root })
  return { kernel, root }
}

void describe('WorkspaceTransactionPreviewCache', () => {
  void test('collapses chained same-file patches into one net preview per path', async () => {
    const { kernel, root } = await createKernel({ 'notes.txt': 'alpha\nbeta\n' })
    const tx = await kernel.prepareEdit({
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'notes.txt',
            oldText: 'alpha',
            newText: 'ALPHA',
          },
        },
        { operation: { type: 'append_text', path: 'notes.txt', text: 'gamma\n' } },
        { operation: { type: 'create_file', path: 'fresh.txt', content: 'one\n' } },
        { operation: { type: 'append_text', path: 'fresh.txt', text: 'two\n' } },
      ],
    })
    // 前提：内核把同一文件的补丁首尾相接，而不是各自基于原文生成。
    assert.equal(tx.patches[1]?.oldContent, tx.patches[0]?.newContent)

    const cache = new WorkspaceTransactionPreviewCache()
    cache.recordPrepared(root, tx, 'session-1')
    const previews = cache.get(tx.transactionId)?.previews ?? []

    assert.deepEqual(
      previews.map(({ path, created, deleted, beforeContent, afterContent }) => ({
        path,
        created,
        deleted,
        beforeContent,
        afterContent,
      })),
      [
        {
          path: 'notes.txt',
          created: false,
          deleted: false,
          beforeContent: 'alpha\nbeta\n',
          afterContent: 'ALPHA\nbeta\ngamma\n',
        },
        {
          path: 'fresh.txt',
          created: true,
          deleted: false,
          beforeContent: '',
          afterContent: 'one\ntwo\n',
        },
      ]
    )
  })

  void test('keeps an overwritten file as a modification with its original content', async () => {
    const { kernel, root } = await createKernel({ 'config.json': '{"a":1}\n' })
    const tx = await kernel.prepareEdit({
      operations: [
        {
          operation: {
            type: 'create_file',
            path: 'config.json',
            content: '{"a":2}\n',
            overwrite: true,
          },
        },
      ],
    })

    const cache = new WorkspaceTransactionPreviewCache()
    cache.recordPrepared(root, tx, 'session-1')
    const preview = cache.get(tx.transactionId)?.preview

    // 覆盖既有文件不是新建：按路径回退要写回原文，而不是把文件删掉。
    assert.equal(preview?.created, false)
    assert.equal(preview?.revertAvailable, true)
    assert.equal(preview?.beforeContent, '{"a":1}\n')
    assert.equal(preview?.afterContent, '{"a":2}\n')
  })

  void test('refuses to offer a revert when the original bytes were never captured', async () => {
    const { kernel, root } = await createKernel({})
    await writeFile(join(root, 'data.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 254, 0, 9, 8]))
    const tx = await kernel.prepareEdit({
      operations: [
        {
          operation: { type: 'create_file', path: 'data.bin', content: 'text\n', overwrite: true },
        },
      ],
    })
    // 前提：内核取不到二进制原文，补丁里没有 oldContent。
    assert.equal(tx.patches[0]?.oldContent, undefined)

    const cache = new WorkspaceTransactionPreviewCache()
    cache.recordPrepared(root, tx, 'session-1')

    // 写回空串会把文件截空，所以这条预览只能展示、不能回退。
    assert.equal(cache.get(tx.transactionId)?.preview.revertAvailable, false)
  })
})
