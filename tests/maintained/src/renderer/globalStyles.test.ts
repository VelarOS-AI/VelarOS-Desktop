import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url))

function readSource(path: string): string {
  return readFileSync(join(repositoryRoot, path), 'utf8')
}

function listSources(directory: string, pattern: RegExp): string[] {
  return readdirSync(join(repositoryRoot, directory), { recursive: true, encoding: 'utf8' })
    .filter((entry) => pattern.test(entry))
    .map((entry) => relative(repositoryRoot, join(repositoryRoot, directory, entry)))
}

function importsOf(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match[1] ?? '')
}

void describe('renderer global stylesheet order', () => {
  void test('loads the global stylesheets before every app module', () => {
    const entry = readSource('src/renderer/src/main.tsx')
    const globalStyles = readSource('src/renderer/src/globalStyles.ts')

    // 开发态样式按模块求值顺序注入：全局样式表必须是入口的第一个导入，组件样式才排在共享原语之后。
    const firstImport = entry.split('\n').find((line) => line.startsWith('import '))
    assert.equal(firstImport, "import './globalStyles'")
    assert.deepEqual(importsOf(globalStyles, /^import '([^']+)'$/gmu), ['./index.css'])
    assert.doesNotMatch(entry, /import '\.\/index\.css'/u)
  })

  void test('keeps the shared UI layers ahead of the Desktop global layer', () => {
    const index = readSource('src/renderer/src/index.css')
    const tailwind = readSource('src/renderer/src/styles/entry/tailwind.css')

    // 共享包的设计令牌 → 共享原语 → 跨产品共享层，之后才是 Desktop 自己的 Tailwind 各层与全局层。
    assert.equal(importsOf(index, /^@import '([^']+)';$/gmu)[0], './styles/entry/tailwind.css')
    assert.deepEqual(importsOf(tailwind, /^@import '([^']+)';$/gmu), [
      '@velaros-ai/ui/styles/tokens/design-tokens.css',
      '@velaros-ai/ui/styles/components/index.css',
      '@velaros-ai/ui/styles/components/product.css',
      'tailwindcss',
    ])
  })

  void test('has a single owner for the global stylesheets', () => {
    // 别处再引一次，全局样式表就可能被重新排到组件模块后面（或者被加载两次）。
    const owners = [
      ...listSources('src/renderer/src', /\.(?:ts|tsx)$/u),
      ...listSources('src/mods', /\.(?:ts|tsx)$/u),
      ...listSources('src/plugins', /\.(?:ts|tsx)$/u),
    ].filter((file) =>
      /['"](?:@velaros-ai\/ui\/styles\/|(?:\.\.?\/)+index\.css['"])/u.test(readSource(file))
    )

    assert.deepEqual(owners, ['src/renderer/src/globalStyles.ts'])
  })

  void test('lets the production build link the global stylesheet first', () => {
    const config = readSource('electron.vite.config.ts')

    assert.match(config, /\n\s+createRendererGlobalStylesheetPlugin\(\),\n/u)
  })
})
