/**
 * @test-meta
 * title: 富文本插件
 * summary: 渲染层 · 工具函数：验证富文本插件的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'
test('renderer markdown exposes shared Streamdown configuration', async () => {
  const module =
    (await import('../../../renderer/src/utils/markdown/streamdownMarkdown.config')) as Record<
      string,
      unknown
    >
  const resolveMode = module.resolveStreamdownMarkdownMode as
    | ((input: { isStreaming: boolean }) => string)
    | undefined
  const plugins = module.STREAMDOWN_MARKDOWN_PLUGINS as Record<string, unknown> | undefined

  assert.equal(typeof resolveMode, 'function')
  assert.equal(resolveMode?.({ isStreaming: true }), 'streaming')
  assert.equal(resolveMode?.({ isStreaming: false }), 'static')
  assert.deepEqual(Object.keys(plugins ?? {}).sort(), ['cjk', 'code', 'math'])
  assert.deepEqual(module.STREAMDOWN_MARKDOWN_LINK_SAFETY, { enabled: false })
  assert.deepEqual(module.STREAMDOWN_MARKDOWN_CONTROLS, {
    code: { copy: true, download: true },
    mermaid: false,
    table: { copy: true, download: true, fullscreen: true },
  })
})

test('renderer markdown enables single-dollar inline math for chat formulas', async () => {
  const module =
    (await import('../../../renderer/src/utils/markdown/streamdownMarkdown.config')) as Record<
      string,
      unknown
    >
  const plugins = module.STREAMDOWN_MARKDOWN_PLUGINS as
    | { math?: { remarkPlugin?: unknown } }
    | undefined
  const remarkPlugin = plugins?.math?.remarkPlugin

  assert.ok(Array.isArray(remarkPlugin), 'math plugin should expose remark-math options')
  assert.deepEqual(remarkPlugin[1], { singleDollarTextMath: true })
})

test('renderer markdown guards currency dollars without disabling inline formulas', async () => {
  const module =
    (await import('../../../renderer/src/utils/markdown/streamdownMarkdownSource.utils')) as Record<
      string,
      unknown
    >
  const prepareText = module.prepareStreamdownMarkdownText as
    | ((markdown: string) => string)
    | undefined

  assert.equal(typeof prepareText, 'function')
  assert.equal(
    prepareText?.('公式 $P(T > t) = e^{-\\mu t}$、$L$、$\\rho$、$O(n)$、$x_i$。'),
    '公式 $P(T > t) = e^{-\\mu t}$、$L$、$\\rho$、$O(n)$、$x_i$。'
  )
  assert.equal(
    prepareText?.('价格 $100、$250、$.99、$ 300、$1,234.56、US$100、USD $200。'),
    '价格 \\$100、\\$250、\\$.99、\\$ 300、\\$1,234.56、US\\$100、USD \\$200。'
  )
  assert.equal(
    prepareText?.('区间 $100-$200，月费 $100/月，变量 $HOME、${HOME}、$PATH、$1、$?。'),
    '区间 \\$100-\\$200，月费 \\$100/月，变量 \\$HOME、\\${HOME}、\\$PATH、\\$1、\\$?。'
  )
  assert.equal(
    prepareText?.('纯文本 $this is not math$ 保持字面量，但 $t = 500\\text{ms}$ 渲染。'),
    '纯文本 \\$this is not math\\$ 保持字面量，但 $t = 500\\text{ms}$ 渲染。'
  )
  assert.equal(
    prepareText?.('未闭合 $P(T > t) 和已转义 \\$100 保持字面量。'),
    '未闭合 \\$P(T > t) 和已转义 \\$100 保持字面量。'
  )
  assert.equal(
    prepareText?.('代码 `$100` 保持。\n```ts\nconst price = \"$250\"\n```\n正文 $999。'),
    '代码 `$100` 保持。\n```ts\nconst price = \"$250\"\n```\n正文 \\$999。'
  )
  assert.equal(
    prepareText?.('块公式保持：\n$$\nW = \\lambda / \\mu\n$$'),
    '块公式保持：\n$$\nW = \\lambda / \\mu\n$$'
  )
})

test('renderer markdown auto-fences unfenced directory tree blocks', async () => {
  const module =
    (await import('../../../renderer/src/utils/markdown/streamdownMarkdownSource.utils')) as Record<
      string,
      unknown
    >
  const prepareText = module.prepareStreamdownMarkdownText as
    | ((markdown: string) => string)
    | undefined

  assert.equal(typeof prepareText, 'function')
  assert.equal(
    prepareText?.(
      '三、Monorepo 包结构\n\nVelarOS-Desktop/\n├── apps/\n│   └── desktop/\n├── packages/\n│   └── core/'
    ),
    '三、Monorepo 包结构\n\n```\nVelarOS-Desktop/\n├── apps/\n│   └── desktop/\n├── packages/\n│   └── core/\n```'
  )
  assert.equal(
    prepareText?.('```\nVelarOS-Desktop/\n├── apps/\n```'),
    '```\nVelarOS-Desktop/\n├── apps/\n```'
  )
  assert.equal(
    prepareText?.('docs/\n\nMore paragraph text'),
    'docs/\n\nMore paragraph text'
  )
})

test('renderer markdown migration removes obsolete direct renderer dependencies', () => {
  const packageJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }

  assert.equal(packageJson.dependencies?.katex, undefined)
  assert.equal(packageJson.dependencies?.['rehype-katex'], undefined)
  assert.equal(packageJson.dependencies?.['remark-math'], undefined)
  assert.equal(packageJson.dependencies?.['react-markdown'], undefined)
  assert.equal(packageJson.dependencies?.['remark-gfm'], undefined)
  assert.equal(packageJson.dependencies?.['react-syntax-highlighter'], undefined)
  assert.equal(packageJson.devDependencies?.['@types/react-syntax-highlighter'], undefined)
})

test('renderer dependency consolidation removes superseded direct UI packages', () => {
  const packageJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }

  assert.equal(packageJson.dependencies?.['lucide-react'], undefined)
  assert.equal(packageJson.dependencies?.['@radix-ui/react-toast'], undefined)
})

test('root package avoids duplicating workspace-only implementation dependencies', () => {
  const packageJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }

  const workspaceOnlyDependencies = [
    '@ai-sdk/anthropic',
    '@ai-sdk/google',
    '@ai-sdk/openai',
    '@lancedb/lancedb',
    'apache-arrow',
    'docx',
    'exceljs',
    'gpt-tokenizer',
    'jszip',
    'mammoth',
    'pdf-lib',
    'pdfjs-dist',
    'pptxgenjs',
  ]

  for (const dependency of workspaceOnlyDependencies) {
    assert.equal(packageJson.dependencies?.[dependency], undefined, dependency)
  }
})

test('streamdown code fence helper chooses a fence longer than code backticks', async () => {
  const module = (await import('../../../renderer/src/utils/markdown/streamdownCodeFence.utils')) as {
    buildStreamdownCodeFence: (input: { code: string; language?: string }) => string
  }

  assert.equal(
    module.buildStreamdownCodeFence({ code: 'const value = `ok`', language: 'ts' }),
    '```ts\nconst value = `ok`\n```'
  )
  assert.equal(
    module.buildStreamdownCodeFence({ code: '```tsx\n<div />\n```', language: 'tsx' }),
    '````tsx\n```tsx\n<div />\n```\n````'
  )
})
