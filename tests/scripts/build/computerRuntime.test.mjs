// 用途：验证 Computer Use 构建缓存覆盖源码变更，发布失败恢复旧运行时且不越出构建根。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  checkComputerPython,
  computerRuntimeSourceHash,
  publishComputerRuntime,
} from '../../../scripts/build/packageComputerUseResources.mjs'

test('a missing required desktop helper rejects the runtime before Python is launched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-computer-missing-helper-'))
  try {
    await assert.rejects(
      checkComputerPython(directory),
      /missing required helper: computer_desktop.py/
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('helper edits invalidate build cache even without a version bump', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-computer-hash-'))
  try {
    await writeFile(join(directory, 'requirements-win.txt'), 'fixture==1\n')
    await writeFile(join(directory, 'helper.py'), 'print(1)\n')
    const first = await computerRuntimeSourceHash(directory, 'requirements-win.txt')
    await writeFile(join(directory, 'helper.py'), 'print(2)\n')
    assert.notEqual(await computerRuntimeSourceHash(directory, 'requirements-win.txt'), first)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a failed runtime publication restores the previous resource package', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-computer-publish-'))
  const output = join(directory, 'computeruse-fixture')
  try {
    await mkdir(output)
    await writeFile(join(output, 'receipt'), 'previous')
    await assert.rejects(
      publishComputerRuntime(join(directory, '.prepare-missing'), output, directory)
    )
    assert.equal(await readFile(join(output, 'receipt'), 'utf8'), 'previous')
    const staging = await mkdtemp(join(directory, '.prepare-'))
    await writeFile(join(staging, 'receipt'), 'next')
    await publishComputerRuntime(staging, output, directory)
    assert.equal(await readFile(join(output, 'receipt'), 'utf8'), 'next')
    assert.deepEqual(await readdir(directory), ['computeruse-fixture'])
    await assert.rejects(
      publishComputerRuntime(join(directory, '..', '.prepare-outside'), output, directory),
      /inside/
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
