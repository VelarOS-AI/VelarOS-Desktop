import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  createRendererGlobalStylesheetPlugin,
  moveStylesheetFirst,
  RendererGlobalStylesChunkName,
} from '../../../../src/devtools/vite/rendererGlobalStylesheet'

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
          rollupOptions: { output: { codeSplitting: { groups: { name: string; test: RegExp }[] } } }
        }
      }
    )()
    const [group] = config.build.rollupOptions.output.codeSplitting.groups

    assert.equal(plugin.apply, 'build')
    assert.equal(group?.name, RendererGlobalStylesChunkName)
    assert.ok(group?.test.test('/repo/src/renderer/src/globalStyles.ts'))
    assert.ok(group?.test.test('C:\\repo\\src\\renderer\\src\\globalStyles.ts'))
    assert.ok(!group?.test.test('/repo/src/renderer/src/main.tsx'))
    assert.ok(!group?.test.test('/repo/src/renderer/src/index.css'))
  })
})
