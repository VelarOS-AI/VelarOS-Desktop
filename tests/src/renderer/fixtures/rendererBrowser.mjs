// 用途：在隔离 Vite 与真实无头 Chromium 中验证 renderer 异步生命周期，只替换外围端口。
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer, isCSSRequest } from 'vite'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

export async function withRendererBrowser({ fixturePath, boundaryModules = {}, plugins = [] }, verify) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'velaros-renderer-browser-'))
  const staticImports = new Map()
  let server
  let browser
  try {
    server = await createServer({
      configFile: false,
      root,
      cacheDir,
      optimizeDeps: { entries: [resolve(root, fixturePath.slice(1))] },
      esbuild: { jsx: 'automatic' },
      plugins: [...plugins, {
        name: 'renderer-test-boundaries',
        enforce: 'pre',
        resolveId(id) {
          const normalized = id.replaceAll('\\', '/').replace(/\.(?:ts|tsx)$/, '')
          const boundary = Object.keys(boundaryModules).find(key =>
            id === key || normalized === resolve(root, 'src/renderer/src', key.slice(2)).replaceAll('\\', '/'))
          return boundary ? `\0${boundary}` : null
        },
        load(id) { return boundaryModules[id.slice(1)] ?? null },
      }, {
        name: 'renderer-test-static-imports',
        enforce: 'post',
        async transform(code, id) {
          if (isCSSRequest(id)) return
          // 虚拟端口的输出 URL 有 /@id/ 包装，而图里存原始 id；在 Vite 改写前记录其正式解析结果。
          const specifiers = this.parse(code).body
            .filter(statement => statement.type === 'ImportDeclaration' ||
              statement.type === 'ExportAllDeclaration' || statement.type === 'ExportNamedDeclaration')
            .flatMap(statement => statement.source ? [statement.source.value] : [])
          const resolved = await Promise.all(specifiers.map(specifier => this.resolve(specifier, id)))
          staticImports.set(id, new Set(resolved.filter(dependency => dependency && !dependency.external)
            .map(dependency => dependency.id)))
        },
      }],
      resolve: { dedupe: ['react', 'react-dom'], alias: {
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
    const html = await readFile(resolve(root, fixturePath.slice(1)), 'utf8')
    const sources = await page.evaluate(html => Array.from(
      new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script[type="module"][src]'),
      script => script.getAttribute('src'),
    ), html)
    const client = server.environments.client
    const entryUrls = sources.map(source => {
      const entry = new URL(source, url)
      return entry.pathname + entry.search
    })
    await warmFixtureModuleGraph(client, entryUrls, staticImports)
    await verify({ page, url, errors })
  } finally {
    try { await browser?.close() }
    finally {
      try { await server?.close() }
      finally { await rm(cacheDir, { recursive: true, force: true }) }
    }
  }
}

async function warmFixtureModuleGraph(client, entryUrls, staticImports) {
  const optimizer = client.depsOptimizer
  let metadata
  do {
    metadata = optimizer.metadata
    const pending = await Promise.all(entryUrls.map(url => client.moduleGraph.ensureEntryFromUrl(url)))
    const visited = new Set()
    // idle 只代表 Vite 的首次抓取已结束；逐个等待真实依赖节点，不能把后续图误当成已预热。
    for (const module of pending) {
      if (visited.has(module) || module.type === 'asset' || optimizer.isOptimizedDepFile(module.id)) continue
      visited.add(module)
      if (!await client.transformRequest(module.url))
        throw new Error(`Renderer fixture module was not transformed: ${module.url}`)
      // CSS 的导入由样式插件处理；其余已转换节点均经过上面的静态边记录 hook。
      if (isCSSRequest(module.url)) continue
      const staticIds = staticImports.get(module.id)
      for (const dependency of module.importedModules)
        if (staticIds.has(dependency.id)) pending.push(dependency)
    }
    await client.waitForRequestsIdle()
    await optimizer.scanProcessing
    await Promise.all(optimizer.metadata.depInfoList.map(dependency => dependency.processing))
    // 新依赖发布会使已转换图失效；使用已发布的身份重新转换，直到图与优化产物属于同一代。
  } while (metadata !== optimizer.metadata)
}
