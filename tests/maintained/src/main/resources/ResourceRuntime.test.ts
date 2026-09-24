import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { createComputerHelperLocator } from '@velaros-ai/velaros/computer'
import { createMarkItDownLocator } from '@velaros-ai/velaros/office'

import { AppResourceRuntimeRegistry } from '../../../../../src/main/platform/infrastructure/resources/AppResourceRuntimeRegistry'

test('current Platform locators read live Desktop enablement and retain physical installation status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-resource-locators-'))
  try {
    const markRoot = join(root, 'markitdown', `markitdown-${process.platform}-${process.arch}`)
    const computerRoot = join(root, 'computer-use', `computeruse-darwin-${process.arch}`)
    const files = [
      join(markRoot, 'package.json'),
      join(markRoot, 'bin', 'markitdown'),
      join(markRoot, 'bin', 'markitdown.cmd'),
      join(computerRoot, 'package.json'),
      join(computerRoot, 'mac_helper.py'),
      join(computerRoot, 'venv', 'bin', 'python'),
    ]
    for (const file of files) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, file.endsWith('package.json') ? '{"version":"1.0.0"}' : '')
      await chmod(file, 0o755)
    }
    const runtime = new AppResourceRuntimeRegistry()
    runtime.registerExtraResourceRoots([` ${root} `, root, ''])
    const roots = runtime.extraResourceRoots()
    roots.push('/not-registered')
    assert.deepEqual(runtime.extraResourceRoots(), [root])
    const office = createMarkItDownLocator({
      resources: runtime,
      resourceRoots: runtime.extraResourceRoots(),
    })
    const computer = createComputerHelperLocator({
      resources: runtime,
      resourceRoots: runtime.extraResourceRoots(),
      platform: 'darwin',
    })
    assert.equal(office.resolve()?.packageRoot, markRoot)
    assert.equal(computer.resolve()?.packageRoot, computerRoot)
    runtime.setDisabledPlugins(['markitdown', 'computeruse'])
    assert.equal(office.resolve(), null)
    assert.equal(computer.resolve(), null)
    assert.equal(office.resolveIgnoringDisabled()?.packageRoot, markRoot)
    assert.equal(computer.resolveIgnoringDisabled()?.packageRoot, computerRoot)
    runtime.setDisabledPlugins([])
    assert.equal(office.resolve()?.packageRoot, markRoot)
    assert.equal(computer.resolve()?.packageRoot, computerRoot)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
