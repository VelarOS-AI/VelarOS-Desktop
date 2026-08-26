import type { Plugin } from 'vite'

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
//   不了 → 不构成外传通道，允许，产品侧「图表引 CDN 库」的能力（见 skills/widget-visual-output）
//   照常可用。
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
  // 纯计算 + DOM。真需要访问外部接口的制品应当走一次显式授权（复用 mod 权限模型），而不是
  // 让所有制品共享一条常开的 https 通道。
  'connect-src': ["'self'"],
})

export function createRendererBuildCspPlugin(): Plugin {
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
