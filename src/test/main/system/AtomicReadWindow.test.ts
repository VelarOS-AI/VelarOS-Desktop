/**
 * @test-meta
 * title: 原子系统文件窗口读取
 * summary: Main · System：验证 read 的行窗口读取不会为了统计总行数消耗完整大文件。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { executeAtomicRead } from '../../../../packages/system-tools/src/atomic/Read'

test('executeAtomicRead returns a bounded line window without exact totals when more file remains', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-atomic-read-window-'))
  try {
    const path = join(rootPath, 'large.log')
    const lines = Array.from({ length: 100_000 }, (_, index) => `line ${index + 1}`)
    await writeFile(path, `${lines.join('\n')}\n`, 'utf8')

    const result = await executeAtomicRead({ path, startLine: 1, endLine: 3 })

    assert.equal(result.content, 'line 1\nline 2\nline 3')
    assert.equal(result.startLine, 1)
    assert.equal(result.endLine, 3)
    assert.equal(result.hasMore, true)
    assert.equal(result.nextStartLine, 4)
    assert.equal(result.totalLines, undefined)
    assert.equal(result.remainingLines, undefined)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
