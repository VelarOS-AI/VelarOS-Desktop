/**
 * @test-meta
 * title: 系统原子文件替换
 * summary: Main · System：验证系统文件写入通过临时文件原子替换并保留目标权限。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { writeSystemFileAtomically } from '../../../../packages/system-tools/src/atomic/Filesystem'

test('writeSystemFileAtomically replaces content, preserves file mode, and removes temp file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-atomic-replace-'))
  try {
    const targetPath = join(rootPath, 'config.txt')
    await writeFile(targetPath, 'old-and-longer\n', { mode: 0o600 })

    await writeSystemFileAtomically(targetPath, Buffer.from('new\n'))

    const updated = await readFile(targetPath, 'utf-8')
    const updatedMode = (await stat(targetPath)).mode & 0o777
    const tempFiles = (await readdir(rootPath)).filter(
      (name) => name.startsWith('config.txt.') && name.endsWith('.tmp')
    )

    assert.equal(updated, 'new\n')
    if (process.platform !== 'win32') {
      assert.equal(updatedMode, 0o600)
    }
    assert.deepEqual(tempFiles, [])
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
