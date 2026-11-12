import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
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

test(
  'one real guest serves model-first creation, DOM overlays and repeated window use without losing state',
  { timeout: 30_000 },
  async () => {
    await mkdir(join(repository, 'scratchpad'), { recursive: true })
    const directory = await mkdtemp(join(repository, 'scratchpad', 'browser-native-'))
    try {
      const main = join(directory, 'probe.mjs')
      await build({
        entryPoints: [
          fileURLToPath(new URL('./fixtures/browserSessionWindows.electron.mjs', import.meta.url)),
        ],
        outfile: main,
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        alias: {
          '@shared': join(repository, 'src/shared'),
          '@velaros/ipc': join(repository, 'packages/ipc/src/index.ts'),
        },
      })
      const args = [main, directory]
      if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
      const result = await runQualityProcess(electron, args, {
        cwd: repository,
        deadline: qualityDeadline(20_000),
        env: {
          ELECTRON_RUN_AS_NODE: undefined,
          VELAROS_DATA_ROOT: join(directory, 'data'),
          VELAROS_SHARED_DATA_ROOT: join(directory, 'shared'),
          VELAR_HOOKS_PORT: '0',
        },
      })
      assert.equal(result.timedOut, false, result.output)
      assert.equal(result.exitCode, 0, result.output)
      assert.match(result.output, /BROWSER_SESSION_NATIVE_PASS/u)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
