import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { AliasOptions, Plugin } from 'vite'

import {
  isLinkedPackageDistPath,
  listLinkedVelarosPackageRoots,
} from './scripts/build/linkedWorkspacePackages.mjs'
import mainBundledPlatformPackages from './scripts/build/mainBundledPlatformPackages.json'
import mainExternalEsmPlatformPackages from './scripts/build/mainExternalEsmPlatformPackages.json'
import { GeneratedDirectories } from './scripts/generatedPaths.mjs'

function isEnabledEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

function resolveDesktopUpdateChannel(value: string | undefined): 'stable' | 'canary' {
  const channel = value?.trim() || 'stable'
  if (channel === 'stable' || channel === 'canary') return channel
  throw new Error(`VELAROS_DESKTOP_UPDATE_CHANNEL 只支持 stable / canary，收到 ${channel}`)
}

const DesktopUpdateChannelModulePath = resolve(
  'src/main/domain/rules/UpdatesEmbeddedUpdateChannel.ts'
)
// 文件搬走而这里没跟上时，插件会静默不生效，canary 包也按 stable 出厂——宁可构建直接失败。
if (!existsSync(DesktopUpdateChannelModulePath))
  throw new Error(`更新通道模块不存在：${DesktopUpdateChannelModulePath}`)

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

/** 主进程使用 Electron 原生 ESM，路径与包加载由各模块显式声明。 */
function createMainNativeEsmPlugin(): Plugin {
  return {
    name: 'velaros-native-esm-main',
    enforce: 'pre',
    configResolved(config) {
      // electron-vite 的自动垫片会扫描依赖注释和模板内的 import 文本；原生入口无需注入 CJS 全局。
      const plugins = config.plugins as Plugin[]
      const shim = plugins.findIndex((plugin) => plugin.name === 'vite:esm-shim')
      if (shim !== -1) plugins.splice(shim, 1)
    },
  }
}

// —— 为什么这份 CSP 同时是「模型产物沙箱」的 CSP ——
// 模型产出的 HTML/SVG 制品跑在 `HtmlPreviewFrame` 的 iframe 里：blob: URL +
// `sandbox="allow-scripts"`（无 `allow-same-origin`，因此是不透明源）。blob: 文档**继承创建者
// 文档的 CSP**，所以壳这里每放开一个来源，等于同时给制品开了同一条通道。
//
// 沙箱本身只挡住了「读」——不透明源读不到宿主 DOM / localStorage / IPC 桥；「写」（出网）
// 只能靠 CSP 挡。而在 AI 产品里外传才是更现实的威胁：一次提示词注入就足以让模型把上下文
// 内容写进它生成的制品，制品一渲染就自动发出去，用户看到的只是一张正常的图表。
//
// 因此外部来源按「攻击者能不能把它当接收端」分两类：
// - **具名 CDN 白名单**：纯静态资源托管，攻击者拿不到它的访问日志，URL 里编码再多数据也回收
//   不了 → 不构成外传通道，允许，产品侧「图表引 CDN 库」的能力照常可用。
// - **裸 `https:`（任意 origin）**：等于把 `fetch` / `<script src>` / `<img src>` 全变成一句话
//   就能用的外传通道 → 一律禁止。
const WidgetCdnSources = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
]
// velaros-grammar: 按需下载的 CodeMirror 语法产物走此特权 scheme 动态 import（无 eval/blob）。
// 'unsafe-inline' 这里去不掉：制品沙箱文档自身就是内联 <script>/<style> 拼出来的（桥接、测量、
// 补丁运行时），换成构建期 nonce 会连带把沙箱打死——壳侧的 XSS 加固要另走路子，不是删这一项。
const ScriptSources = ["'self'", "'unsafe-inline'", 'velaros-grammar:', ...WidgetCdnSources]
const StyleSources = ["'self'", "'unsafe-inline'", ...WidgetCdnSources]
const FrameSources = ["'self'", 'blob:']

function buildCsp(directives: Record<string, string[]>): string {
  return Object.entries(directives)
    .map(([directive, values]) => `${directive} ${values.join(' ')}`)
    .join('; ')
}

// 开发态由 Vite dev server 以响应头下发：HMR 的 ws、链接工作区包的回源、本地代理都要放行，
// 收紧这里只会把开发环境弄挂而不改变出厂水位——真正被用户跑到的是下面的 build CSP。
export const rendererDevCsp = buildCsp({
  'default-src': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'object-src': ["'none'"],
  'frame-src': FrameSources,
  'script-src': ScriptSources,
  'style-src': StyleSources,
  'img-src': ["'self'", 'data:', 'blob:', 'https:', 'http:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", 'ws:', 'wss:', 'http:', 'https:'],
})

export const rendererBuildCsp = buildCsp({
  'default-src': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'object-src': ["'none'"],
  'frame-src': FrameSources,
  'script-src': ScriptSources,
  'style-src': StyleSources,
  'img-src': ["'self'", 'data:', 'blob:', ...WidgetCdnSources],
  'font-src': ["'self'", 'data:'],
  // 默认切断出网：壳自己不发任何直连请求（网络一律走 IPC 到 main），制品里的图表库也都是
  // 纯计算 + DOM。真需要访问外部接口的制品应当走一次显式授权，而不是让所有制品共享一条常开的
  // https 通道。
  'connect-src': ["'self'"],
})

function createRendererBuildCspPlugin(): Plugin {
  return {
    name: 'renderer-build-csp-plugin',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: rendererBuildCsp,
          },
          injectTo: 'head',
        },
      ]
    },
  }
}

/** 全局样式表单独成块时的块名；产物里对应 `assets/global-styles-[hash].css`。 */
export const RendererGlobalStylesChunkName = 'global-styles'

/** 渲染进程的全局样式入口模块（见 src/renderer/src/globalStyles.ts）。 */
const RendererGlobalStylesModulePattern = /[\\/]src[\\/]renderer[\\/]src[\\/]globalStyles\.ts$/u

const StylesheetLinkPattern = /<link\b[^>]*\brel="stylesheet"[^>]*>/gu

// —— 为什么生产构建要单独处理全局样式表 ——
// 开发态样式按模块求值顺序注入，globalStyles 是入口的第一个导入，全局样式表自然排在最前。生产构建
// 按块拼样式：入口直接引用的共享块（会话气泡、滚动导航……）各自的样式先链接，入口自己的样式最后
// 链接，于是合在入口里的全局样式表反而排到这些块的 CSS Module 后面，同特异性时原语赢。这里把
// globalStyles（连同它引入的 index.css）单独成块，让全局样式落进自己的样式表文件，再把这张样式表的
// 链接挪到 head 里所有样式表之前；其余样式保持 Vite 原有的顺序。懒加载块的样式运行时追加到 head
// 末尾，本来就在它之后。
export function createRendererGlobalStylesheetPlugin(): Plugin {
  return {
    name: 'renderer-global-stylesheet-plugin',
    apply: 'build',
    config() {
      return {
        build: {
          rollupOptions: {
            output: {
              codeSplitting: {
                groups: [
                  {
                    name: RendererGlobalStylesChunkName,
                    test: RendererGlobalStylesModulePattern,
                  },
                ],
              },
            },
          },
        },
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const stylesheet = Object.values(bundle ?? {}).find(
          (output) =>
            output.type === 'asset' && output.names.includes(`${RendererGlobalStylesChunkName}.css`)
        )
        if (!stylesheet) {
          throw new Error(
            '全局样式表没有单独成块：检查 globalStyles.ts 是否仍是渲染进程入口的第一个导入。'
          )
        }
        return moveStylesheetFirst(html, stylesheet.fileName)
      },
    },
  }
}

/** 把指向 `fileName` 的样式表链接挪到 HTML 里第一张样式表之前；其余链接的相对顺序不变。 */
export function moveStylesheetFirst(html: string, fileName: string): string {
  const links = [...html.matchAll(StylesheetLinkPattern)]
  const target = links.find((link) => link[0].includes(`/${fileName}"`))
  if (!target) throw new Error(`index.html 里没有 ${fileName} 的样式表链接。`)

  const first = links[0]
  if (!first || first.index === target.index) return html

  const lineStart = html.lastIndexOf('\n', target.index) + 1
  const lineEnd = target.index + target[0].length
  const ownLine = html.slice(lineStart, target.index).trim() === '' && html[lineEnd] === '\n'
  const removeStart = ownLine ? lineStart : target.index
  const removeEnd = ownLine ? lineEnd + 1 : lineEnd
  const firstLineStart = html.lastIndexOf('\n', first.index) + 1
  const indent = html.slice(firstLineStart, first.index)
  const withoutTarget = html.slice(0, removeStart) + html.slice(removeEnd)

  return `${withoutTarget.slice(0, first.index)}${target[0]}\n${indent}${withoutTarget.slice(first.index)}`
}

function createRendererResolveAliases(): AliasOptions {
  return [
    {
      find: /^@business$/,
      replacement: resolve('src/renderer/src/components/business/index.ts'),
    },
    {
      find: /^@business\/(.+)$/,
      replacement: resolve('src/renderer/src/components/business/$1'),
    },
    {
      find: /^@business-styles\/(.+)$/,
      replacement: resolve('src/renderer/src/styles/components/business/$1'),
    },
    { find: '@components', replacement: resolve('src/renderer/src/components') },
    { find: '@utils', replacement: resolve('src/renderer/src/utils') },
    { find: '@hooks', replacement: resolve('src/renderer/src/hooks') },
    { find: '@features', replacement: resolve('src/renderer/src/features') },
    { find: '@pages', replacement: resolve('src/renderer/src/pages') },
    { find: '@styles', replacement: resolve('src/renderer/src/styles') },
    { find: '@', replacement: resolve('src/renderer/src') },
    { find: '@shared', replacement: resolve('src/shared') },
    { find: /^@velaros\/ipc$/, replacement: resolve('packages/ipc/src/index.ts') },
    { find: /^@velaros\/ipc\/(.+)$/, replacement: resolve('packages/ipc/src/$1') },
  ]
}

/** 开发态 CSS Modules 类名写成 `文件名__类名`，在 Elements 面板里能直接对上源码。 */
function createDevScopedName(localName: string, filename: string): string {
  const fileName = basename(filename).replace(/\.(module\.)?(css|scss|sass|less)$/, '')
  return `${fileName}__${localName}`
}

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'
  const desktopUpdateChannel = resolveDesktopUpdateChannel(
    process.env.VELAROS_DESKTOP_UPDATE_CHANNEL
  )
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP)
  const enableSourceMaps = mode !== 'production' && (mode !== 'development' || enableDevSourceMaps)
  const linkedWorkspacePackages =
    mode === 'development' ? listLinkedVelarosPackageRoots(resolve('.')) : []
  const electronBuildRoot = resolve(GeneratedDirectories.electron)

  return {
    main: {
      plugins: [
        createMainNativeEsmPlugin(),
        createDesktopUpdateChannelPlugin(desktopUpdateChannel),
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
            index: resolve('src/main/index.ts'),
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
            id.startsWith('@modelcontextprotocol/sdk'),
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@main': resolve('src/main'),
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
          allow: [resolve('.')],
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
        // 链接进来的 UI 包也必须复用宿主的单一 React runtime，避免跨仓 node_modules 产生双实例。
        dedupe: ['react', 'react-dom'],
      },
      css: {
        modules: {
          generateScopedName:
            mode === 'development' ? createDevScopedName : '[name]__[local]___[hash:base64:5]',
        },
      },
      plugins: [
        createRendererBuildCspPlugin(),
        createRendererGlobalStylesheetPlugin(),
        react(),
        tailwindcss(),
      ],
    },
  }
})
