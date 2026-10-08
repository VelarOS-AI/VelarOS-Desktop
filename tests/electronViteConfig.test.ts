import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  createRendererGlobalStylesheetPlugin,
  moveStylesheetFirst,
  rendererBuildCsp,
  rendererDevCsp,
  RendererGlobalStylesChunkName,
} from '../electron.vite.config'

/**
 * 生产态 CSP 同时是模型产物沙箱的 CSP（blob: iframe 继承创建者文档的 CSP）。
 * 这里锁的是「出网通道」水位：任何一条裸 `https:` / `http:` 回到 fetch / script / img 上，
 * 都等于给提示词注入重新开了一条把上下文外传的路。
 */
function readDirective(csp: string, directive: string): string[] {
  const entry = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === directive || part.startsWith(`${directive} `))
  assert.ok(entry, `CSP 缺少 ${directive}`)
  return entry.split(/\s+/u).slice(1)
}

void describe('renderer CSP', () => {
  void test('生产态禁止制品直连任意外部 origin', () => {
    assert.deepEqual(readDirective(rendererBuildCsp, 'connect-src'), ["'self'"])
  })

  void test('生产态的远程脚本 / 样式 / 图片只认具名来源，没有裸 scheme 通配', () => {
    for (const directive of ['script-src', 'style-src', 'img-src', 'font-src', 'default-src']) {
      const sources = readDirective(rendererBuildCsp, directive)
      assert.ok(
        !sources.includes('https:') && !sources.includes('http:'),
        `${directive} 不得出现裸 https:/http: 通配，实际为 ${sources.join(' ')}`
      )
      for (const source of sources) {
        assert.ok(
          !source.startsWith('http://'),
          `${directive} 的外部来源必须走 https，实际为 ${source}`
        )
      }
    }
  })

  void test('两态都保留既有的基础加固项', () => {
    for (const csp of [rendererBuildCsp, rendererDevCsp]) {
      assert.deepEqual(readDirective(csp, 'object-src'), ["'none'"])
      assert.deepEqual(readDirective(csp, 'base-uri'), ["'self'"])
      assert.deepEqual(readDirective(csp, 'frame-ancestors'), ["'none'"])
      assert.deepEqual(readDirective(csp, 'form-action'), ["'self'"])
    }
  })

  void test('开发态仍放行 HMR 所需的 ws 回源', () => {
    const sources = readDirective(rendererDevCsp, 'connect-src')
    assert.ok(sources.includes("'self'"))
    assert.ok(sources.includes('ws:'))
  })
})

/** 与 Vite 注入到 index.html 的形状一致：入口所引共享块的样式在前，全局样式表的块最后。 */
const BuiltHtml = [
  '<head>',
  '    <script type="module" crossorigin src="./assets/index-a1.js"></script>',
  '    <link rel="modulepreload" crossorigin href="./assets/react-dom-b2.js">',
  '    <link rel="stylesheet" crossorigin href="./assets/MessageBubble-c3.css">',
  '    <link rel="stylesheet" crossorigin href="./assets/conversation-d4.css">',
  '    <link rel="stylesheet" crossorigin href="./assets/index-e5.css">',
  '    <link rel="stylesheet" crossorigin href="./assets/global-styles-f6.css">',
  '  </head>',
].join('\n')

function stylesheetOrder(html: string): string[] {
  return [...html.matchAll(/<link rel="stylesheet" crossorigin href="\.\/assets\/([^"]+)">/gu)].map(
    (match) => match[1] ?? ''
  )
}

void describe('renderer global stylesheet plugin', () => {
  void test('links the global stylesheet before every other stylesheet', () => {
    const html = moveStylesheetFirst(BuiltHtml, 'assets/global-styles-f6.css')

    assert.deepEqual(stylesheetOrder(html), [
      'global-styles-f6.css',
      'MessageBubble-c3.css',
      'conversation-d4.css',
      'index-e5.css',
    ])
    // 只挪这一张：脚本、预加载与其余样式表的相对顺序不变，也不留空行。
    assert.equal(html.split('\n').length, BuiltHtml.split('\n').length)
    assert.match(html, /index-a1\.js"><\/script>\n\s+<link rel="modulepreload"/u)
    assert.equal(moveStylesheetFirst(html, 'assets/global-styles-f6.css'), html)
  })

  void test('refuses to build when the global stylesheet is missing', () => {
    assert.throws(
      () => moveStylesheetFirst(BuiltHtml, 'assets/other.css'),
      /没有 assets\/other\.css/u
    )
  })

  void test('splits only the global styles module into its own chunk, in production builds', () => {
    const plugin = createRendererGlobalStylesheetPlugin()
    const config = (
      plugin.config as () => {
        build: {
          rollupOptions: {
            output: { codeSplitting: { groups: Array<{ name: string; test: RegExp }> } }
          }
        }
      }
    )()
    const [group] = config.build.rollupOptions.output.codeSplitting.groups

    assert.equal(plugin.apply, 'build')
    assert.equal(group?.name, RendererGlobalStylesChunkName)
    assert.ok(group?.test.test('/repo/src/renderer/src/styles/globalStyles.ts'))
    assert.ok(group?.test.test('C:\\repo\\src\\renderer\\src\\styles\\globalStyles.ts'))
    assert.ok(!group?.test.test('/repo/src/renderer/src/main.tsx'))
    assert.ok(!group?.test.test('/repo/src/renderer/src/styles/index.css'))
  })
})
