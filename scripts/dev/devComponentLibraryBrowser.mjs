// 用途：启动独立网页版组件库开发预览。
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'

import { createComponentLibraryResolveAliases } from '../../dev/electron-vite/rendererResolveAliases.ts'

const DefaultPort = 5201
const RendererRoot = resolve('apps/desktop/src/renderer')
const ComponentLibraryHtml = resolve(RendererRoot, 'index.component-library.html')

function readPort() {
  const value = Number(process.env.COMPONENT_LIBRARY_PORT ?? DefaultPort)

  return Number.isInteger(value) && value > 0 ? value : DefaultPort
}

function shouldOpenBrowser() {
  return !process.argv.includes('--no-open') && process.env.CI !== 'true'
}

function openBrowser(url) {
  const platform = process.platform
  const command = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open'
  const args = platform === 'win32' ? ['/c', 'start', '', url] : [url]

  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
  })

  child.unref()
}

const server = await createServer({
  root: RendererRoot,
  configFile: false,
  mode: 'development',
  // 独占依赖预构建缓存：本服务与 app dev server 同 root 但插件集不同（config hash 必不同），
  // 共用 node_modules/.vite 会在 app 运行中重写 deps 产物，毒化其 immutable HTTP 缓存,
  // 造成聊天消息「Failed to fetch dynamically imported module」渲染失败。绝对路径,避免落进源码树。
  cacheDir: resolve('node_modules/.vite-component-library'),
  // 与主配置同理：启动时固化依赖预构建集合,避免会话中途 re-optimization 自毒（glob 相对 root）。
  optimizeDeps: {
    entries: ['index.component-library.html', 'apps/desktop/src/**/*.{ts,tsx}'],
  },
  server: {
    host: '127.0.0.1',
    port: readPort(),
    strictPort: false,
    open: false,
    // ui/kernel 簇拆至 sibling 仓后别名引用仓外源码;显式 allow 时默认工作区根推断被替换,
    // 须把本仓根一并列入(与 electron.vite.config.ts renderer 段同判)。
    fs: {
      allow: [
        resolve('.'),
        resolve('../velaros-kernel'),
        resolve('../velaros-ui'),
        resolve('../velaros-browser'),
      ],
    },
  },
  resolve: {
    alias: createComponentLibraryResolveAliases(process.cwd()),
  },
  css: {
    modules: {
      generateScopedName: '[name]__[local]',
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'component-library-root-html',
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          if (request.url === '/' || request.url === '/index.html') {
            request.url = '/index.component-library.html'
          }
          next()
        })
      },
    },
  ],
  appType: 'spa',
  build: {
    rollupOptions: {
      input: ComponentLibraryHtml,
    },
  },
})

await server.listen()

const localUrl = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${readPort()}/`

server.printUrls()
console.log(`\nVelarOS 组件库（独立网页入口）: ${localUrl}`)

if (shouldOpenBrowser()) {
  openBrowser(localUrl)
}

async function shutdown() {
  await server.close()
  process.exit(0)
}

process.on('SIGINT', () => {
  void shutdown()
})

process.on('SIGTERM', () => {
  void shutdown()
})
