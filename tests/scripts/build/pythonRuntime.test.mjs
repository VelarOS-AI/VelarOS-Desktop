// 真实应用解释器的离线导入与读写检查，不使用系统 Python 或真实桌面。
import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  assertStandardPython,
  prepareStandardPython,
  pythonExecutable,
} from '../../../scripts/build/pythonRuntime.mjs'

const repo = join(import.meta.dirname, '../../..')
test('standard Python dependencies are pinned with wheel hashes', async () => {
  const lock = await readFile(join(repo, 'scripts/build/python-requirements.txt'), 'utf8')
  const lines = lock
    .replaceAll('\\\n', '')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
  assert.ok(lines.some((line) => line.startsWith('pandas==')))
  for (const line of lines) assert.match(line, /^[\w.-]+==[\w.]+(\s+--hash=sha256:[a-f0-9]{64})+$/u)
})
test('packaged CPython works after relocation and without system packages', {
  skip: process.env.VELAROS_OFFLINE_BUILD !== '1',
}, async () => {
  const root = await prepareStandardPython(repo)
  assert.ok(pythonExecutable(root).startsWith(root))
  if (process.platform === 'darwin') {
    const bin = join(root, 'python/bin')
    const executable = await realpath(join(bin, 'python3.12'))
    for (const alias of ['python', 'python3']) {
      assert.equal(await realpath(join(bin, alias)), executable)
    }
    assert.equal(executable, join(await realpath(bin), 'python3.12'))
  }
  await assertStandardPython(root)
})
