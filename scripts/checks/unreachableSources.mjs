#!/usr/bin/env node
// 用途：从各进程入口按 TypeScript 的模块解析走导入图，src 与 IPC 契约里走不到的源文件一律报错（死文件零容忍）。
//
// 死导出门（deadExports.mjs）按标识符判「导出有没有人用」，整份文件没人导入时它看不出来：
// 没人导入的桶文件还会用 `export * from` 把别的死代码挂成「有人用」。这道门补上文件这一层。
//
// 判定：
//  ① 根是打进产物的入口（下方 EntryFiles）；测试不算根——只给测试用的代码放在 tests/ 里；
//  ② 静态 import / export from、动态 import()、`new URL('./x', import.meta.url)`、CSS 的 @import 都算一条边；
//     `?asset`、`?modulePath` 这类查询后缀先去掉再解析；
//  ③ 解析用类型检查分区的选项（别名与 bundler 解析），落到 node_modules 的不跟；
//  ④ 扫描面是 git 管着的 .ts/.tsx/.mts/.css（声明文件除外），被忽略的本地文件不算。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** 打进产物的入口：主进程、预加载、渲染进程，以及 IPC 契约包对外的两个入口。 */
const EntryFiles = [
  'src/main/index.ts',
  'src/preload/index.ts',
  'src/renderer/src/main.tsx',
  'src/renderer/src/features/codeViewer/office/standalone/officePreviewEntry.tsx',
  'packages/ipc/src/index.ts',
  'packages/ipc/src/protocol/index.ts',
]
const ScanRoots = ['src/', 'packages/ipc/src/']
const SourcePattern = /\.(?:ts|tsx|mts|css)$/u
const RendererRoot = resolve(ROOT_DIR, 'src/renderer/src')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

function readCompilerOptions(configPath) {
  const absolutePath = resolve(ROOT_DIR, configPath)
  const { config } = ts.readConfigFile(absolutePath, ts.sys.readFile)
  return ts.parseJsonConfigFileContent(config, ts.sys, dirname(absolutePath)).options
}

const NodeOptions = readCompilerOptions('tsconfig/node.json')
const WebOptions = readCompilerOptions('tsconfig/web.json')

function listSources() {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(
      (path) =>
        ScanRoots.some((root) => path.startsWith(root)) &&
        SourcePattern.test(path) &&
        !path.endsWith('.d.ts') &&
        existsSync(resolve(ROOT_DIR, path))
    )
}

function collectSpecifiers(file, source) {
  if (file.endsWith('.css')) {
    return [...source.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/gu)].map((match) => match[1])
  }
  const specifiers = ts
    .preProcessFile(source, true, true)
    .importedFiles.map((item) => item.fileName)
  for (const match of source.matchAll(/new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/gu)) {
    specifiers.push(match[1])
  }
  return specifiers
}

/** 解析到本仓里的文件；外部包、资源文件与解析不了的返回 null。 */
function resolveSpecifier(specifier, from) {
  const clean = specifier.replace(/\?.*$/u, '')
  if (clean.endsWith('.css') || from.endsWith('.css')) {
    const target = clean.startsWith('@/')
      ? resolve(RendererRoot, clean.slice(2))
      : clean.startsWith('.')
        ? resolve(dirname(from), clean)
        : null
    return target && existsSync(target) ? target : null
  }
  const options = from.startsWith(`${resolve(ROOT_DIR, 'src/renderer')}${sep}`)
    ? WebOptions
    : NodeOptions
  const resolved = ts.resolveModuleName(clean, from, options, ts.sys).resolvedModule
  // TypeScript 在 Windows 也返回正斜杠；遍历键与入口、renderer 边界统一为宿主绝对路径。
  return resolved && !resolved.isExternalLibraryImport ? resolve(resolved.resolvedFileName) : null
}

const reached = new Set()
const queue = EntryFiles.map((entry) => resolve(ROOT_DIR, entry))
for (const entry of queue) {
  if (!existsSync(entry)) {
    console.error(`unreachableSources: 入口 ${toPosix(entry)} 不存在，先更新 EntryFiles。`)
    process.exit(1)
  }
}
while (queue.length > 0) {
  const file = queue.pop()
  if (reached.has(file)) continue
  reached.add(file)
  for (const specifier of collectSpecifiers(file, readFileSync(file, 'utf8'))) {
    const target = resolveSpecifier(specifier, file)
    if (target && !reached.has(target) && !target.includes(`${sep}node_modules${sep}`)) {
      queue.push(target)
    }
  }
}

const sources = listSources()
const unreachable = sources.filter((path) => !reached.has(resolve(ROOT_DIR, path))).sort()

if (unreachable.length > 0) {
  console.error(
    'unreachableSources 探针失败：下面的源文件从任何入口都走不到（没人导入）。删掉它们，或把它接回用它的地方；' +
      '只给测试用的代码放进 tests/。'
  )
  for (const path of unreachable) console.error(`  - ${path}`)
  process.exit(1)
}

console.log(`OK: unreachableSources 通过——${sources.length} 个源文件都能从入口走到。`)
