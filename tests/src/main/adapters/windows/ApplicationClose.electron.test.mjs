import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import electron from 'electron'
import { build } from 'esbuild'

import {
  qualityDeadline,
  runQualityProcess,
} from '../../../../../scripts/checks/qualityProcess.mjs'

const repository = fileURLToPath(new URL('../../../../../', import.meta.url))
const aliases = {
  '@main': join(repository, 'src/main'),
  '@shared': join(repository, 'src/shared'),
  '@': join(repository, 'src/renderer/src'),
  '@velaros/ipc/protocol': join(repository, 'packages/ipc/src/protocol/index.ts'),
  '@velaros/ipc': join(repository, 'packages/ipc/src/index.ts'),
}

test(
  'real Electron exits after save failure or pending attachments and preserves committed data and shutdown ordering',
  { timeout: 45_000 },
  async () => {
    await mkdir(join(repository, 'scratchpad'), { recursive: true })
    const directory = await mkdtemp(join(repository, 'scratchpad', 'd17-exit-probe-'))
    const mainDirectory = join(directory, 'main')
    const runtime = join(directory, 'runtime')
    let server
    try {
      await mkdir(join(runtime, 'electron', 'logs'), { recursive: true })
      const main = join(mainDirectory, 'probe.mjs')
      const renderer = join(directory, 'renderer.js')
      await build({
        entryPoints: [
          fileURLToPath(new URL('./fixtures/applicationClose.electron.mjs', import.meta.url)),
        ],
        outfile: main,
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        alias: aliases,
        define: { 'import.meta.dirname': JSON.stringify(mainDirectory) },
        plugins: [
          {
            name: 'native-window-assets',
            setup(builder) {
              builder.onResolve({ filter: /\?asset$/ }, (args) => ({
                path: resolve(args.resolveDir, args.path.slice(0, -6)),
                namespace: 'asset-path',
              }))
              builder.onLoad({ filter: /.*/, namespace: 'asset-path' }, (args) => ({
                loader: 'js',
                contents: `export default ${JSON.stringify(args.path)}`,
              }))
            },
          },
        ],
      })
      await build({
        entryPoints: [join(repository, 'src/preload/index.ts')],
        outfile: join(directory, 'preload/index.js'),
        bundle: true,
        platform: 'node',
        format: 'cjs',
        external: ['electron'],
        alias: aliases,
      })
      await build({
        entryPoints: [
          fileURLToPath(new URL('./fixtures/applicationClose.renderer.jsx', import.meta.url)),
        ],
        outfile: renderer,
        bundle: true,
        platform: 'browser',
        format: 'esm',
        jsx: 'automatic',
        // 此隔离包直接消费公开 barrel；保留真实模块初始化，不采纳包级副作用裁剪声明。
        ignoreAnnotations: true,
        sourcemap: 'external',
        alias: aliases,
        define: {
          'process.env.NODE_ENV': '"development"',
          'import.meta.env': '{"DEV":true,"PROD":false,"MODE":"test"}',
        },
        plugins: [
          {
            name: 'peripheral-renderer-contexts',
            setup(builder) {
              builder.onResolve({ filter: /^@\/contexts\/GlobalMessageContext$/ }, () => ({
                path: 'messages',
                namespace: 'probe-context',
              }))
              builder.onLoad({ filter: /.*/, namespace: 'probe-context' }, () => ({
                loader: 'js',
                resolveDir: repository,
                contents: 'export function useGlobalMessage() { return window.probeMessage; }',
              }))
            },
          },
        ],
      })
      const script = await readFile(renderer)
      const html = `<div id="root"></div><script>
window.probeErrors = [];
window.reportProbeError = error => {
  const detail = error instanceof Error ? error.stack : String(error);
  window.probeErrors.push(detail);
  console.error(detail);
};
window.addEventListener('error', event => window.reportProbeError(event.error || event.message));
window.addEventListener('unhandledrejection', event => window.reportProbeError(event.reason));
</script><script type="module">import('/renderer.js').catch(window.reportProbeError);</script>`
      server = createServer((request, response) => {
        response.setHeader(
          'Content-Type',
          request.url === '/renderer.js' ? 'text/javascript' : 'text/html'
        )
        response.end(request.url === '/renderer.js' ? script : html)
      })
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const address = server.address()
      for (const mode of ['normal', 'save-failure']) {
        const runRoot = join(runtime, mode)
        await mkdir(join(runRoot, 'electron', 'logs'), { recursive: true })
        // 场景通过环境变量传入，避免额外裸位置参数让 Windows Electron 在执行入口前退出。
        const args = [main, runRoot, `http://127.0.0.1:${address.port}`]
        if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox')
        const result = await runQualityProcess(electron, args, {
          cwd: repository,
          deadline: qualityDeadline(30_000),
          env: {
            ELECTRON_RUN_AS_NODE: undefined,
            VELAROS_DATA_ROOT: join(runRoot, 'data'),
            VELAROS_SHARED_DATA_ROOT: join(runRoot, 'shared'),
            VELAR_HOOKS_PORT: '0',
            VELAROS_CLOSE_PROBE_MODE: mode,
          },
        })
        if (result.exitCode !== 0) {
          const artifact = join(repository, 'scratchpad', 'd17-native-close-renderer-failure.js')
          await writeFile(artifact, script)
          await writeFile(`${artifact}.map`, await readFile(`${renderer}.map`))
          process.stderr.write(`Native renderer failure artifacts: ${artifact} and .map\n`)
        }
        assert.equal(result.timedOut, false, result.output)
        assert.equal(result.exitCode, 0, `${mode}: ${result.output}`)
        assert.match(result.output, /APPLICATION_CLOSE_NATIVE_PASS/u)
        assert.deepEqual(JSON.parse(await readFile(join(runRoot, 'result.json'), 'utf8')), {
          mode,
          closed: true,
          tailVerified: true,
          disposalCount: 1,
          releasedLocks: 1,
          acknowledged: mode === 'save-failure' ? 0 : 1,
          errorLogged: mode === 'save-failure',
        })
      }
    } finally {
      try {
        if (server)
          await new Promise((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve()))
          )
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  }
)
