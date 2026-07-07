// 用途：启动独立网页版组件库开发预览。
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'

import { createComponentLibraryResolveAliases } from '../../dev/electron-vite/rendererResolveAliases.ts'

const DefaultPort = 5201
const RendererRoot = resolve('src/renderer')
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
  server: {
    host: '127.0.0.1',
    port: readPort(),
    strictPort: false,
    open: false,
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
