import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'

const DefaultPort = 5201
const ComponentLibraryPath = '/#/component-library'

function readPort() {
  const value = Number(process.env.COMPONENT_LIBRARY_PORT ?? DefaultPort)

  return Number.isInteger(value) && value > 0 ? value : DefaultPort
}

function shouldOpenBrowser() {
  return !process.argv.includes('--no-open') && process.env.CI !== 'true'
}

function getComponentLibraryUrl(serverUrl) {
  const url = new URL(serverUrl)
  url.hash = ComponentLibraryPath.slice(1)

  return url.href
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
  root: resolve('src/renderer'),
  configFile: false,
  mode: 'development',
  define: {
    __VELAROS_ENABLE_AIRJELLY__: JSON.stringify(true),
  },
  server: {
    host: '127.0.0.1',
    port: readPort(),
    strictPort: false,
    open: false,
  },
  resolve: {
    alias: {
      '@': resolve('src/renderer/src'),
      '@shared': resolve('src/shared'),
    },
  },
  css: {
    modules: {
      generateScopedName: '[name]__[local]',
    },
  },
  plugins: [react(), tailwindcss()],
})

await server.listen()

const localUrl = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${readPort()}/`
const componentLibraryUrl = getComponentLibraryUrl(localUrl)

server.printUrls()
console.log(`\nComponent library browser preview: ${componentLibraryUrl}`)

if (shouldOpenBrowser()) {
  openBrowser(componentLibraryUrl)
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
