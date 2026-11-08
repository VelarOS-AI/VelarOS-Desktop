// 用途：在隔离 Vite 与真实无头 Chromium 中验证 renderer 异步生命周期，只替换外围端口。
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

export async function withRendererBrowser({ fixturePath, boundaryModules = {} }, verify) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'velaros-renderer-browser-'))
  let server
  let browser
  try {
    server = await createServer({
      configFile: false,
      root,
      cacheDir,
      optimizeDeps: { entries: [resolve(root, fixturePath.slice(1))] },
      esbuild: { jsx: 'automatic' },
      plugins: [{
        name: 'renderer-test-boundaries',
        enforce: 'pre',
        resolveId(id) {
          const normalized = id.replaceAll('\\', '/').replace(/\.(?:ts|tsx)$/, '')
          const boundary = Object.keys(boundaryModules).find(key =>
            id === key || normalized === resolve(root, 'src/renderer/src', key.slice(2)).replaceAll('\\', '/'))
          return boundary ? `\0${boundary}` : null
        },
        load(id) { return boundaryModules[id.slice(1)] ?? null },
      }],
      resolve: { alias: {
        '@': resolve(root, 'src/renderer/src'),
        '@shared': resolve(root, 'src/shared'),
        '@ipc': resolve(root, 'packages/ipc/src'),
      } },
      server: { host: '127.0.0.1', port: 0, watch: null },
    })
    await server.listen()
    browser = await chromium.launch({ headless: true, timeout: 15000 })
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const url = `http://127.0.0.1:${server.httpServer.address().port}${fixturePath}`
    const html = await server.transformIndexHtml(fixturePath, await readFile(resolve(root, fixturePath.slice(1)), 'utf8'))
    const sources = await page.evaluate(html => Array.from(
      new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script[type="module"][src]'),
      script => script.getAttribute('src'),
    ), html)
    const client = server.environments.client
    // HTML 的预热调用不等待入口；先完成真实入口转换，idle 才能覆盖其全部静态导入图。
    await Promise.all(sources.map(async source => {
      const entry = new URL(source, url)
      const path = entry.pathname + entry.search
      if (!await client.transformRequest(path)) throw new Error(`Renderer fixture module was not transformed: ${path}`)
    }))
    await client.waitForRequestsIdle()
    await client.depsOptimizer.scanProcessing
    await Promise.all(client.depsOptimizer.metadata.depInfoList.map(dependency => dependency.processing))
    await verify({ page, url, errors })
  } finally {
    try { await browser?.close() }
    finally {
      try { await server?.close() }
      finally { await rm(cacheDir, { recursive: true, force: true }) }
    }
  }
}
