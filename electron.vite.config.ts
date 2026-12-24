import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

import {
  isLinkedPackageDistPath,
  listLinkedVelarosPackageRoots,
} from './scripts/build/linkedWorkspacePackages.mjs'
import mainExternalEsmPlatformPackages from './scripts/build/mainExternalEsmPlatformPackages.json'
import { readSourceAliases, toViteAliases } from './scripts/build/sourceAliases.mjs'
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
const FrameSources = ["'self'", 'blob:', 'velaros-feature:']
const GeneratedMediaSource = 'velaros-media://generated'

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
  'img-src': ["'self'", 'data:', 'blob:', 'https:', 'http:', GeneratedMediaSource],
  'media-src': ["'self'", GeneratedMediaSource],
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
  'img-src': ["'self'", 'data:', 'blob:', GeneratedMediaSource, ...WidgetCdnSources],
  'media-src': ["'self'", GeneratedMediaSource],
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

/** 渲染进程的全局样式入口模块（见 src/renderer/src/styles/globalStyles.ts）。 */
const RendererGlobalStylesModulePattern =
  /[\\/]src[\\/]renderer[\\/]src[\\/]styles[\\/]globalStyles\.ts$/u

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

// 别名只在 tsconfig 的 paths 里定义：主进程与 preload 用 node 分区那份，渲染进程用 web 分区那份。
const NodeSourceAliases = toViteAliases(readSourceAliases('tsconfig/node.json'))
const WebSourceAliases = toViteAliases(readSourceAliases('tsconfig/web.json'))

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
          // 主进程只把这些留给运行时从 node_modules 加载：Electron 内建、原生模块、TypeScript 标准库与外部 ESM
          // 平台包。其余依赖（内联名单里的 @velaros-ai/core、IPC 契约等）全部打进 bundle。
          external: (id: string) =>
            id === 'electron' ||
            id === 'electron-updater' ||
            id === 'typescript' ||
            id.startsWith('typescript/') ||
            mainExternalEsmPlatformPackages.some(
              (name) => id === name || id.startsWith(`${name}/`)
            ) ||
            id === 'better-sqlite3' ||
            id === '@napi-rs/canvas',
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: NodeSourceAliases,
      },
    },
    preload: {
      build: {
        outDir: resolve(electronBuildRoot, 'preload'),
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
        alias: NodeSourceAliases,
      },
    },
    renderer: {
      cacheDir: resolve(GeneratedDirectories.buildCache, 'renderer-vite'),
      // 显式固定根 src/renderer 与 index.html，别让 renderer 工作目录依赖工具隐式默认值。
      root: resolve('src/renderer'),
      build: {
        outDir: resolve(electronBuildRoot, 'renderer'),
        // Renderer 任何模式都不输出 map；主进程/预加载仅允许显式 dev:sourcemap 调试。
        sourcemap: false,
        minify: isProduction,
        license: { fileName: 'licenses/renderer-dependencies.md' },
        reportCompressedSize: !isProduction,
        rollupOptions: {
          input: resolve('src/renderer/index.html'),
          // STABILITY GUARD: 自动分块出来的块之间有环，rolldown 默认不保证「被导入的模块先执行」。
          // UI 包里 `const Dialog = DialogPrimitive.Root` 这类模块顶层取值落进环里时，会在对方的块
          // 还没执行完的时候读到 undefined——界面整棵树渲染不出来（React #130），窗口一片空白，
          // 构建和类型检查都不报错。块怎么分跟着模块图变，哪个模块哪天掉进环里没有信号，所以让打包器
          // 按源码顺序执行模块；代价是产物大约多 0.6%。
          output: { strictExecutionOrder: true },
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
        // 扫描已覆盖全部页面依赖，完成的预构建无需继续等待首屏静态导入抓取。
        holdUntilCrawlEnd: false,
      },
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
          // 预构建模块可在开发期间重写；由响应禁止缓存，不在应用启动时清整份 session 缓存。
          'Cache-Control': 'no-store',
        },
        fs: {
          allow: [resolve('.')],
        },
        port: 5200,
        // 本地链接包的 build 会先清空 dist。逐文件 HMR 会在这段事务窗口读取半成品并制造
        // “module not found”噪音；devFast 为 renderer 固定启动时的完整包快照，重启后加载新版。
        watch:
          linkedWorkspacePackages.length > 0
            ? {
                ignored: (path) => isLinkedPackageDistPath(path, linkedWorkspacePackages),
              }
            : undefined,
        // 在 Electron 初始化期间预热入口及两个动态加载边界；静态依赖由 Vite 递归预转换。
        // 只预热聊天页会使根运行时仍沿浏览器请求逐层转换，拖慢冷启动；无需逐文件列出输入区。
        warmup: {
          clientFiles: [
            './src/main.tsx',
            './src/runtime/AppRuntime.tsx',
            './src/pages/ChatPage.tsx',
          ],
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: WebSourceAliases,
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
