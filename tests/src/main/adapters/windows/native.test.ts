import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { mock } from 'bun:test'

const opened: string[] = []
void mock.module('electron', () => ({
  BrowserWindow: {},
  dialog: {},
  shell: {
    openPath: async (path: string) => {
      opened.push(path)
      return ''
    },
  },
}))
const { openPathWithSystemDefault } = await import('@main/adapters/windows/native')

void test('directory-only fallback never launches a file and opens an existing directory', async () => {
  const prefix = join(tmpdir(), 'velaros-native-path-')
  const directory = await mkdtemp(prefix)
  try {
    const file = join(directory, 'report.txt')
    await writeFile(file, 'report')
    assert.deepEqual(await openPathWithSystemDefault(file, true), { path: file, opened: false })
    assert.deepEqual(opened, [])
    assert.deepEqual(await openPathWithSystemDefault(directory, true), {
      path: directory,
      opened: true,
    })
    assert.deepEqual(opened, [directory])
    await assert.rejects(openPathWithSystemDefault(join(directory, 'missing'), true))
    assert.deepEqual(opened, [directory])
    await openPathWithSystemDefault(file)
    assert.deepEqual(opened, [directory, file])
  } finally {
    assert.ok(directory.startsWith(prefix))
    await rm(directory, { recursive: true, force: true })
  }
})
