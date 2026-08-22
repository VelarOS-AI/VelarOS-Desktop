import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { build } from 'vite'

import {
  createDesktopBuildTimeModCompositionPlugin,
  resolveDesktopBuildTimeModComposition,
} from './vite/desktopBuildTimeModComposition'

const [configPath, expectedModId] = process.argv.slice(2)
if (!configPath)
  throw new Error(
    'usage: bun src/devtools/modCompositionSmoke.ts <composition-config> [expected-mod-id]'
  )

const composition = resolveDesktopBuildTimeModComposition(configPath)
if (!composition) throw new Error('缺少 Desktop 编译期 Mod composition 配置。')

const smokeRoot = await mkdtemp(join(tmpdir(), 'velaros-mod-composition-smoke-'))

async function buildCompositionAxis(kind: 'main' | 'renderer'): Promise<string> {
  const extension = kind === 'renderer' ? 'tsx' : 'ts'
  const defaultModulePath = resolve(`src/composition/buildTimeMods/${kind}.${extension}`)
  const entryPath = join(smokeRoot, `${kind}-entry.ts`)
  const outDir = join(smokeRoot, kind)
  await writeFile(entryPath, `export * from ${JSON.stringify(defaultModulePath)}\n`)

  await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'warn',
    plugins: [
      createDesktopBuildTimeModCompositionPlugin({
        kind,
        defaultModulePath,
        composition,
      }),
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: entryPath,
        formats: ['es'],
        fileName: () => `${kind}.js`,
      },
      rollupOptions: {
        external: (id) => id === 'react' || id.startsWith('react/'),
      },
    },
  })

  const outputs = (await readdir(outDir, { recursive: true }))
    .filter((path) => path.endsWith('.js'))
    .map((path) => join(outDir, path))
  return (await Promise.all(outputs.map((path) => readFile(path, 'utf8')))).join('\n')
}

try {
  const [mainOutput, rendererOutput] = await Promise.all([
    buildCompositionAxis('main'),
    buildCompositionAxis('renderer'),
  ])
  if (
    expectedModId &&
    (!mainOutput.includes(expectedModId) || !rendererOutput.includes(expectedModId))
  )
    throw new Error(`composition smoke 输出未同时包含预期 Mod id：${expectedModId}`)

  console.info(
    JSON.stringify({
      configPath: composition.configPath,
      expectedModId: expectedModId ?? null,
      mainBundled: true,
      rendererBundled: true,
    })
  )
} finally {
  await rm(smokeRoot, { recursive: true, force: true })
}
