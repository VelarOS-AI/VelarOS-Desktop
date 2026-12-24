import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import electron from 'electron'
import { build } from 'esbuild'
import { createServer } from 'vite'

import { qualityDeadline, runQualityProcess } from '../../../../scripts/checks/qualityProcess.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

test('真实浏览器窗口从启动到导航、错误恢复与首页保持一致', { timeout: 60_000 }, async () => {
  await mkdir(join(root, 'scratchpad'), { recursive: true })
  const directory = await mkdtemp(join(root, 'scratchpad', 'browser-window-'))
  let server
  try {
    server = await createServer({
      configFile: false,
      root: join(root, 'src/renderer'),
      cacheDir: join(directory, 'vite'),
      esbuild: { jsx: 'automatic' },
      resolve: {
        dedupe: ['react', 'react-dom'],
        alias: { '@': join(root, 'src/renderer/src'), '@shared': join(root, 'src/shared') },
      },
      optimizeDeps: {
        entries: [
          join(root, 'tests/src/main/browser/fixtures/browserWindow/index.html').replaceAll(
            '\\',
            '/'
          ),
          'src/features/browser/BrowserWindowPage.tsx',
          'src/features/browser/panels/*.tsx',
        ],
      },
      plugins: [
        tailwindcss(),
        {
          name: 'browser-test-config',
          enforce: 'pre',
          resolveId(id) {
            if (id.endsWith('/AppConfigProvider')) return '\0browser-test-config'
          },
          load(id) {
            if (id === '\0browser-test-config')
              return 'export function useAppConfig(){return {browser:{config:{searchEngine:"bing"}}}}'
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root] } },
    })
    await server.listen()
    await server.environments.client.depsOptimizer.scanProcessing
    await Promise.all(
      server.environments.client.depsOptimizer.metadata.depInfoList.map(
        (dependency) => dependency.processing
      )
    )
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const main = join(directory, 'main.mjs')
    const preload = join(directory, 'preload.cjs')
    const alias = {
      '@shared': join(root, 'src/shared'),
      '@velaros/ipc/protocol': join(root, 'packages/ipc/src/protocol/index.ts'),
      '@velaros/ipc/feature-actions': join(root, 'packages/ipc/src/feature-actions.ts'),
      '@velaros/ipc/feature-contract': join(root, 'packages/ipc/src/feature-contract.ts'),
      '@velaros/ipc': join(root, 'packages/ipc/src/index.ts'),
    }
    await build({
      entryPoints: [join(root, 'tests/src/main/browser/fixtures/browserWindow/electron.mjs')],
      outfile: main,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      alias,
    })
    await build({
      entryPoints: [join(root, 'src/preload/index.ts')],
      outfile: preload,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['electron'],
      alias,
    })
    const args = [main, directory, preload, origin]
    if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
    const result = await runQualityProcess(electron, args, {
      cwd: root,
      deadline: qualityDeadline(45_000),
      env: {
        ELECTRON_RUN_AS_NODE: undefined,
        ELECTRON_RENDERER_URL: origin,
        VELAROS_DATA_ROOT: join(directory, 'data'),
        VELAROS_SHARED_DATA_ROOT: join(directory, 'shared'),
        VELAR_HOOKS_PORT: '0',
      },
    })
    assert.equal(result.timedOut, false, result.output)
    assert.equal(result.exitCode, 0, result.output)
    assert.match(result.output, /BROWSER_WINDOW_INTEGRATION_PASS/)
  } finally {
    await server?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
