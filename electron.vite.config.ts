import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

import {
  isLinkedPackageDistPath,
  listLinkedVelarosPackageRoots,
} from './scripts/build/linkedWorkspacePackages.mjs'
import mainBundledPlatformPackages from './scripts/build/mainBundledPlatformPackages.json'
import mainExternalEsmPlatformPackages from './scripts/build/mainExternalEsmPlatformPackages.json'
import { GeneratedDirectories } from './scripts/generatedPaths.mjs'
import { createMainNativeEsmPlugin } from './src/devtools/vite/mainNativeEsm'
import {
  createDesktopBuildTimeModCompositionPlugin,
  DesktopBuildTimeModCompositionEnv,
  resolveDesktopBuildTimeModComposition,
} from './src/devtools/vite/desktopBuildTimeModComposition'
import { createRendererBuildCspPlugin, rendererDevCsp } from './src/devtools/vite/rendererCsp'
import { createRendererGlobalStylesheetPlugin } from './src/devtools/vite/rendererGlobalStylesheet'
import {
  createDevBindDataComponentVitePlugin,
  createDevScopedName,
} from './src/devtools/vite/rendererDevSupport'
import { createRendererResolveAliases } from './src/devtools/vite/rendererResolveAliases'

function isEnabledEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

function resolveDesktopUpdateChannel(value: string | undefined): 'stable' | 'canary' {
  const channel = value?.trim() || 'stable'
  if (channel === 'stable' || channel === 'canary') return channel
  throw new Error(`VELAROS_DESKTOP_UPDATE_CHANNEL 只支持 stable / canary，收到 ${channel}`)
}

const DesktopUpdateChannelModulePath = resolve('src/main/platform/updates/embeddedUpdateChannel.ts')

function createDesktopUpdateChannelPlugin(channel: 'stable' | 'canary'): Plugin {
  return {
    name: 'velaros-desktop-update-channel',
    load(id) {
      return id === DesktopUpdateChannelModulePath
        ? `export default ${JSON.stringify(channel)}`
        : null
    },
  }
}

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'
  const desktopUpdateChannel = resolveDesktopUpdateChannel(
    process.env.VELAROS_DESKTOP_UPDATE_CHANNEL
  )
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP)
  const enableSourceMaps = mode !== 'production' && (mode !== 'development' || enableDevSourceMaps)
  const enableDevBindDataComponent =
    mode === 'development' && isEnabledEnv(process.env.VELAROS_DEV_BIND_DATA_COMPONENT)
  const buildTimeModComposition = resolveDesktopBuildTimeModComposition(
    process.env[DesktopBuildTimeModCompositionEnv]
  )
  const linkedWorkspacePackages =
    mode === 'development' ? listLinkedVelarosPackageRoots(resolve('.')) : []
  const electronBuildRoot = resolve(GeneratedDirectories.electron)

  return {
    main: {
      plugins: [
        createMainNativeEsmPlugin(),
        createDesktopUpdateChannelPlugin(desktopUpdateChannel),
        createDesktopBuildTimeModCompositionPlugin({
          kind: 'main',
          defaultModulePath: resolve('src/composition/buildTimeMods/main.ts'),
          composition: buildTimeModComposition,
        }),
      ],
      build: {
        outDir: resolve(electronBuildRoot, 'main'),
        // 明确需要内联的依赖与产品 IPC 随主进程一起构建。
        externalizeDeps: {
          exclude: [...mainBundledPlatformPackages, '@velaros/ipc'],
        },
        sourcemap: enableSourceMaps,
        // 生产主进程同样压缩；这不是不可逆“加密”，但能减少体积并提高直接阅读成本。
        minify: isProduction,
        reportCompressedSize: !isProduction,
        rollupOptions: {
          input: {
            index: resolve('src/main/platform/index.ts'),
          },
          // 主进程由 Electron 原生 ESM loader 加载。
          output: {
            format: 'es',
            entryFileNames: '[name].mjs',
            chunkFileNames: 'chunks/[name]-[hash].mjs',
          },
          treeshake: mode === 'development' ? false : undefined,
          // Electron must stay a runtime builtin; native/CLI-only packages also stay external.
          external: (id: string) =>
            id === 'electron' ||
            id === 'electron-updater' ||
            id === 'rrule' ||
            id === 'typescript' ||
            id.startsWith('typescript/') ||
            mainExternalEsmPlatformPackages.some(
              (name) => id === name || id.startsWith(`${name}/`)
            ) ||
            id === 'better-sqlite3' ||
            id === '@napi-rs/canvas' ||
            id === '@colbymchenry/codegraph' ||
            id.startsWith('@colbymchenry/codegraph-') ||
            id.startsWith('@modelcontextprotocol/sdk'),
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@lancedb/lancedb': resolve('src/main/knowledge/LanceDbPlatformAdapter.ts'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@main': resolve('src/main'),
          '@agent-engines': resolve('src/agent-engines'),
          '@mods': resolve('src/mods'),
          '@plugins': resolve('src/plugins'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    preload: {
      build: {
        outDir: resolve(electronBuildRoot, 'preload'),
        externalizeDeps: {
          exclude: ['@velaros-ai/core', '@velaros/ipc'],
        },
        sourcemap: enableSourceMaps,
        minify: isProduction,
        reportCompressedSize: !isProduction,
        // 显式固定根 src/preload 入口，避免构建工具默认值变化时漂移。
        rollupOptions: {
          input: resolve('src/preload/index.ts'),
          output: {
            format: 'cjs',
            entryFileNames: '[name].js',
            chunkFileNames: 'chunks/[name]-[hash].js',
          },
          // Preload 运行在 Electron 提供的受限 CommonJS 环境中；这里必须解析到运行时
          // builtin，而不能把 npm 的 electron 启动器内联成一个可执行文件路径字符串。
          external: (id: string) => id === 'electron',
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    renderer: {
      // 显式固定根 src/renderer 与 index.html，别让 renderer 工作目录依赖工具隐式默认值。
      root: resolve('src/renderer'),
      build: {
        outDir: resolve(electronBuildRoot, 'renderer'),
        // Renderer 任何模式都不输出 map；主进程/预加载仅允许显式 dev:sourcemap 调试。
        sourcemap: false,
        minify: isProduction,
        reportCompressedSize: !isProduction,
        rollupOptions: {
          input: resolve('src/renderer/index.html'),
        },
      },
      // STABILITY GUARD: 扫描全部 renderer 源码（含 React.lazy 的字面量动态 import）,
      // 让依赖预构建集合在 dev server 启动时一次性固化。默认只从 index.html 静态爬,
      // 懒加载路径首次触达新依赖会触发会话中途 re-optimization——deps chunk 全部换名而
      // ?v=browserHash 不变,已打开窗口的 immutable HTTP 缓存被毒化,聊天消息渲染必抛
      // 「Failed to fetch dynamically imported module」且无法页内恢复。依赖集固化后,
      // 重复预构建产物逐字节一致,并行 dev 实例共写 node_modules/.vite 也不再互相破坏。
      // glob 相对 vite root（src/renderer）解析。
      optimizeDeps: {
        entries: ['index.html', 'src/**/*.{ts,tsx}'],
      },
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        fs: {
          allow: [resolve('.'), ...(buildTimeModComposition?.sourceRoots ?? [])],
        },
        port: 5200,
        // 本地链接包的 build 会先清空 dist。逐文件 HMR 会在这段事务窗口读取半成品并制造
        // “module not found”噪音；devFast 观察稳定 package root，等 exports 完整后统一刷新一次。
        watch:
          linkedWorkspacePackages.length > 0
            ? {
                ignored: (path) => isLinkedPackageDistPath(path, linkedWorkspacePackages),
              }
            : undefined,
        // PERF GUARD: Chat 是默认右侧路由；提前转换这些冷启动瀑布入口，避免页面首屏后
        // 再等 conversation / composer 的整条模块图。不要只留下 ChatPage 单文件，Vite dev
        // 不会替动态入口完整预热其子图。此配置仅影响 dev server，不改变生产分包。
        warmup: {
          clientFiles: [
            './src/pages/ChatPage.tsx',
            './src/components/chat/composer/**/*.{ts,tsx}',
            './src/hooks/chat/composer/**/*.{ts,tsx}',
          ],
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: createRendererResolveAliases(),
        // 仓外编译期 Mod 也必须复用 Host 的单一 React runtime，避免跨仓 node_modules 产生双实例。
        dedupe: ['react', 'react-dom'],
      },
      css: {
        modules: {
          generateScopedName:
            mode === 'development' ? createDevScopedName : '[name]__[local]___[hash:base64:5]',
        },
      },
      plugins: [
        createDesktopBuildTimeModCompositionPlugin({
          kind: 'renderer',
          defaultModulePath: resolve('src/composition/buildTimeMods/renderer.tsx'),
          composition: buildTimeModComposition,
        }),
        createRendererBuildCspPlugin(),
        createRendererGlobalStylesheetPlugin(),
        ...(enableDevBindDataComponent ? [createDevBindDataComponentVitePlugin()] : []),
        react(),
        tailwindcss(),
      ],
    },
  }
})
