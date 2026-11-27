import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { createServer } from 'vite'

import electronViteConfig, {
  createRendererGlobalStylesheetPlugin,
  moveStylesheetFirst,
  rendererBuildCsp,
  rendererDevCsp,
  RendererGlobalStylesChunkName,
} from '../electron.vite.config'

void test('开发服务器的 HTML、源码与真实预构建依赖都禁止 HTTP 缓存', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-dev-cache-'))
  const config = electronViteConfig({ mode: 'development', command: 'serve' })
  let server: Awaited<ReturnType<typeof createServer>> | undefined
  try {
    const dependency = join(root, 'node_modules/cache-fixture')
    await mkdir(dependency, { recursive: true })
    await writeFile(join(root, 'package.json'), '{"private":true,"type":"module"}')
    await writeFile(join(root, 'index.html'), '<script type="module" src="/entry.js"></script>')
    await writeFile(
      join(root, 'entry.js'),
      'import { value } from "cache-fixture"; export { value }'
    )
    await writeFile(
      join(dependency, 'package.json'),
      '{"name":"cache-fixture","version":"1.0.0","type":"module","exports":"./index.js"}'
    )
    await writeFile(join(dependency, 'index.js'), 'export const value = "optimized"')
    server = await createServer({
      configFile: false,
      root,
      cacheDir: join(root, 'vite-cache'),
      logLevel: 'silent',
      optimizeDeps: { include: ['cache-fixture'], noDiscovery: true },
      server: { host: '127.0.0.1', port: 0, headers: config.renderer!.server!.headers },
    })
    await server.listen()
    const origin = server.resolvedUrls!.local[0]!
    const entry = await server.transformRequest('/entry.js')
    const optimizedUrl = entry!.code.match(
      /from\s+["']([^"']*\/deps\/cache-fixture\.js\?v=[^"']+)["']/u
    )?.[1]
    assert.ok(optimizedUrl, '入口必须实际引用 Vite 生成的预构建依赖')
    for (const path of ['/', '/entry.js', optimizedUrl]) {
      const response = await fetch(new URL(path, origin))
      assert.equal(response.status, 200, path)
      assert.equal(response.headers.get('cache-control'), 'no-store', path)
      assert.equal(response.headers.get('content-security-policy'), rendererDevCsp, path)
      const body = await response.text()
      if (path === optimizedUrl) assert.match(body, /optimized/u)
    }
  } finally {
    await server?.close()
    await rm(root, { force: true, recursive: true })
  }
})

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
  void test('发布版和开发版允许加载聊天归档中的图片、视频和音频', () => {
    for (const csp of [rendererBuildCsp, rendererDevCsp]) {
      assert.ok(readDirective(csp, 'img-src').includes('velaros-media://generated'))
      assert.deepEqual(readDirective(csp, 'media-src'), ["'self'", 'velaros-media://generated'])
    }
  })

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
