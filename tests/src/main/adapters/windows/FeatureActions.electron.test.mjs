import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import electron from 'electron'
import { build } from 'esbuild'

import {
  qualityDeadline,
  runQualityProcess,
} from '../../../../../scripts/checks/qualityProcess.mjs'

const repository = fileURLToPath(new URL('../../../../../', import.meta.url))
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url))

test('chat and transcript selection invoke installed v2 actions through preload, IPC and a real sandboxed Chromium Worker', {
  timeout: 45_000,
}, async () => {
  const scratch = join(repository, '.velaros/workspace')
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, 'feature-actions-'))
  try {
    const alias = {
      '@velaros/ipc/feature-actions': join(repository, 'packages/ipc/src/feature-actions.ts'),
      '@velaros/ipc/feature-contract': join(repository, 'packages/ipc/src/feature-contract.ts'),
      '@velaros/ipc/protocol': join(repository, 'packages/ipc/src/protocol/index.ts'),
      '@velaros/ipc': join(repository, 'packages/ipc/src/index.ts'),
      '@shared': join(repository, 'src/shared'),
      '@': join(repository, 'src/renderer/src'),
      '@main': join(repository, 'src/main'),
    }
    await build({
      entryPoints: [join(fixtures, 'featureActions.electron.mjs')],
      outfile: join(root, 'main.mjs'),
      platform: 'node',
      format: 'esm',
      bundle: true,
      packages: 'external',
      alias,
    })
    await build({
      entryPoints: [join(repository, 'src/preload/index.ts')],
      outfile: join(root, 'preload.cjs'),
      platform: 'browser',
      format: 'cjs',
      bundle: true,
      external: ['electron'],
      alias,
    })
    await build({
      entryPoints: [join(fixtures, 'featureActions.renderer.jsx')],
      outfile: join(root, 'renderer.js'),
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      bundle: true,
      alias,
      loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.hot': 'undefined' },
      logLevel: 'silent',
    })
    await writeFile(
      join(root, 'index.html'),
      '<!doctype html><meta charset=utf-8><link rel="stylesheet" href="./renderer.css"><div id="root"></div><script defer src="./renderer.js"></script>'
    )
    const result = await runQualityProcess(electron, [join(root, 'main.mjs'), root], {
      cwd: repository,
      deadline: qualityDeadline(32_000),
      env: {
        ELECTRON_RUN_AS_NODE: undefined,
        VELAROS_DATA_ROOT: join(root, 'data'),
        VELAROS_SHARED_DATA_ROOT: join(root, 'shared'),
      },
    })
    assert.equal(result.timedOut, false, result.output)
    assert.equal(result.exitCode, 0, result.output)
    assert.match(result.output, /FEATURE_ACTIONS_PASS/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
