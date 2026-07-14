#!/usr/bin/env node
// 用途：构建浏览器运行时使用的 DevTools Performance Engine vendor bundle。
// 构建 DevTools 性能 trace 引擎 vendor bundle：
//   packages/browser-runtime/vendor/devtools-performance-engine/devtoolsPerformanceEngine.mjs
//
// 引擎来自 Chromium 官方 npm 包 chrome-devtools-frontend（BSD-3-Clause），
// 消费方式吸收自 Google 的 chrome-devtools-mcp（Apache-2.0）：
// 直接编译 front_end TS 源码 + 用 en-US locales / codemirror stub 替换掉浏览器专属依赖。
//
// bundle 是提交进仓库的生成产物；升级引擎时改 PINNED_VERSION 后重跑本脚本即可：
//   node scripts/build/buildDevtoolsPerformanceEngine.mjs
import { execFileSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const PINNED_VERSION = '1.0.1652307'
const REGISTRIES = [
  process.env.VELAROS_NPM_REGISTRY?.trim(),
  'https://registry.npmmirror.com',
  'https://registry.npmjs.org',
].filter(Boolean)

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const vendorDir = join(
  repoRoot,
  'packages/browser-runtime/vendor/devtools-performance-engine'
)

function disableLegacyModuleDynamicImport(bundle) {
  const legacyDynamicImport =
    /loadLegacyModule\(([A-Za-z_$][\w$]*)\)\{return console\.log\("Loading legacy module: "\+\1\),import\(`\.\.\/\.\.\/\$\{\1\}`\)\.then\(([A-Za-z_$][\w$]*)=>\(console\.log\("Loaded legacy module: "\+\1\),\2\)\)\}/u
  const next = bundle.replace(
    legacyDynamicImport,
    (_match, modulePath) =>
      `loadLegacyModule(${modulePath}){return Promise.reject(new Error("DevTools legacy module loading is disabled in VelarOS trace engine: "+${modulePath}))}`
  )
  if (next === bundle) {
    throw new Error('DevTools legacy module dynamic import pattern was not found.')
  }
  return next
}

async function downloadTarball(workDir) {
  let lastError = null
  for (const registry of REGISTRIES) {
    const url = `${registry}/chrome-devtools-frontend/-/chrome-devtools-frontend-${PINNED_VERSION}.tgz`
    try {
      console.log(`downloading ${url}`)
      const response = await fetch(url)
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
      const tarballPath = join(workDir, 'cdf.tgz')
      await pipeline(Readable.fromWeb(response.body), createWriteStream(tarballPath))
      return tarballPath
    } catch (error) {
      lastError = error
      console.warn(`registry failed: ${registry}: ${error.message}`)
    }
  }
  throw lastError ?? new Error('no registry available')
}

/** DevTools 构建期生成文件的 Node 侧替身（做法同 chrome-devtools-mcp scripts/post-build.ts）。 */
async function writeStubs(packageRoot) {
  const localesPath = join(packageRoot, 'front_end/core/i18n/locales.js')
  await writeFile(
    localesPath,
    [
      "export const LOCALES = ['en-US'];",
      "export const BUNDLED_LOCALES = ['en-US'];",
      "export const DEFAULT_LOCALE = 'en-US';",
      "export const REMOTE_FETCH_PATTERN = '@HOST@/remote/serve_file/@VERSION@/core/i18n/locales/@LOCALE@.json';",
      "export const LOCAL_FETCH_PATTERN = './locales/@LOCALE@.json';",
      '',
    ].join('\n'),
    'utf8'
  )

  const codeMirrorDir = join(packageRoot, 'front_end/third_party/codemirror.next')
  await mkdir(codeMirrorDir, { recursive: true })
  await writeFile(
    join(codeMirrorDir, 'codemirror.next.js'),
    [
      'export default {};',
      'export const cssStreamParser = () => Promise.resolve({ startState: () => ({}) });',
      'export class StringStream { constructor() {} }',
      'export const css = { cssLanguage: { parser: { parse: () => ({ topNode: { getChild: () => null } }) } } };',
      '',
    ].join('\n'),
    'utf8'
  )

  // 上游 HostRuntime 用顶层 await 做 node/browser 双端探测；
  // 主进程输出是 CJS，顶层 await 过不了 rollup——固定成同步的 Node 版本。
  await writeFile(
    join(packageRoot, 'front_end/core/platform/HostRuntime.ts'),
    [
      "import * as Node from './node/HostRuntime.js';",
      'export const IS_NODE = true;',
      'export const IS_BROWSER = false;',
      'export const HOST_RUNTIME = Node.HOST_RUNTIME;',
      '',
    ].join('\n'),
    'utf8'
  )
}

async function writeEntry(workDir, packageRoot) {
  const entryPath = join(workDir, 'entry.mts')
  const frontEnd = JSON.stringify(join(packageRoot, 'front_end')).slice(1, -1)
  await writeFile(
    entryPath,
    [
      '// 引擎入口：与 chrome-devtools-frontend/mcp/mcp.ts 的 trace 相关子集保持一致。',
      `import '${frontEnd}/core/sdk/sdk-meta.js'`,
      `import '${frontEnd}/models/workspace/workspace-meta.js'`,
      '',
      `export * as TraceEngine from '${frontEnd}/models/trace/trace.js'`,
      `export { PerformanceInsightFormatter } from '${frontEnd}/models/ai_assistance/data_formatters/PerformanceInsightFormatter.js'`,
      `export { PerformanceTraceFormatter } from '${frontEnd}/models/ai_assistance/data_formatters/PerformanceTraceFormatter.js'`,
      `export { AgentFocus } from '${frontEnd}/models/ai_assistance/performance/AIContext.js'`,
      '// i18n 引导所需（insight runner 依赖 i18nString，未初始化 locale 会整体抛错→model 变空）。',
      `export * as I18n from '${frontEnd}/core/i18n/i18n.js'`,
      '',
    ].join('\n'),
    'utf8'
  )
  return entryPath
}

async function main() {
  const workDir = await mkdtemp(join(tmpdir(), 'velaros-devtools-engine-'))
  try {
    const tarballPath = await downloadTarball(workDir)
    console.log('extracting front_end sources…')
    execFileSync('tar', ['-xzf', tarballPath, '-C', workDir, 'package/front_end'], {
      stdio: 'inherit',
    })
    const packageRoot = join(workDir, 'package')
    await writeStubs(packageRoot)
    const entryPath = await writeEntry(workDir, packageRoot)

    await mkdir(vendorDir, { recursive: true })
    const outfile = join(vendorDir, 'devtoolsPerformanceEngine.mjs')
    const banner = [
      '// Generated file — do not edit. Rebuild with scripts/build/buildDevtoolsPerformanceEngine.mjs',
      `// Bundled from chrome-devtools-frontend@${PINNED_VERSION} (BSD-3-Clause, The Chromium Authors).`,
      '// Consumption pattern adapted from chrome-devtools-mcp (Apache-2.0, Google LLC).',
      '// See NOTICE.md in this directory.',
    ].join('\n')
    console.log('bundling with esbuild…')
    execFileSync(
      join(repoRoot, 'node_modules/.bin/esbuild'),
      [
        entryPath,
        '--bundle',
        '--minify',
        '--format=esm',
        '--platform=node',
        '--target=node22',
        `--banner:js=${banner}`,
        `--outfile=${outfile}`,
        '--log-limit=8',
      ],
      { stdio: 'inherit' }
    )

    const bundle = disableLegacyModuleDynamicImport(await readFile(outfile, 'utf8'))
    await writeFile(outfile, bundle, 'utf8')
    console.log(`done: ${outfile} (${(bundle.length / 1048576).toFixed(2)} MB)`)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

await main()
