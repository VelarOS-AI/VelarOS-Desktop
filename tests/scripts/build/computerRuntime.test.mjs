// 用途：验证 Computer Use 构建缓存覆盖源码变更，发布失败恢复旧运行时且不越出构建根。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  checkComputerPython,
  computerRuntimeSourceHash,
  pruneComputerPython,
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

test('runtime pruning removes build files while retaining Python sources and GUI dependencies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-computer-prune-'))
  const removed = [
    'include/Python.h',
    'libs/python312.lib',
    'Lib/idlelib/idle.py',
    'Lib/turtledemo/demo.py',
    'Lib/ensurepip/_bundled/pip.whl',
    'Lib/site-packages/pip/__init__.py',
    'Lib/site-packages/cua_driver/bin/cua-driver.exe',
    'Lib/site-packages/pip-25.0.dist-info/METADATA',
    'Lib/site-packages/PIL/__pycache__/Image.cpython-312.pyc',
    'Scripts/pip.exe',
    'Scripts/pip3.12.exe',
  ]
  const retained = [
    'LICENSE.txt',
    'python.exe',
    'python312.dll',
    'Lib/encodings/utf_8.py',
    'Lib/tkinter/__init__.py',
    'tcl/tk8.6/tk.tcl',
    'Lib/site-packages/PIL/Image.py',
    'Lib/site-packages/pillow-11.3.0.dist-info/METADATA',
    'Scripts/other.exe',
    'Lib/site-packages/cua_driver/_native.py',
  ]
  try {
    for (const path of [...removed, ...retained]) {
      const parts = path.split('/')
      const name = parts.pop()
      await mkdir(join(directory, 'python', ...parts), { recursive: true })
      await writeFile(join(directory, 'python', ...parts, name), path)
    }
    await pruneComputerPython(directory)
    await pruneComputerPython(directory)
    for (const path of removed)
      await assert.rejects(readFile(join(directory, 'python', path)), { code: 'ENOENT' })
    for (const path of retained)
      assert.equal(await readFile(join(directory, 'python', path), 'utf8'), path)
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

const python = process.env.VELAROS_COMPUTER_TEST_PYTHON
test('packaged Cua Driver maps background and real input without replaying refused actions', {
  skip: !python,
}, async () => {
  const source = await readFile(new URL('./cua_driver_test.py', import.meta.url))
  execFileSync(python, ['-B', '-'], {
    cwd: join(
      import.meta.dirname,
      '../../../build/electron/resources/computer-use',
      `computeruse-${process.platform}-${process.arch}`
    ),
    input: source,
    timeout: 30000,
  })
})
