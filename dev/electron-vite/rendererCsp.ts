import type { Plugin } from 'vite'

const WidgetExternalSources = ['https:']
// velaros-grammar: 按需下载的 CodeMirror 语法产物走此特权 scheme 动态 import（无 eval/blob）。
const ScriptSources = ["'self'", "'unsafe-inline'", 'velaros-grammar:', ...WidgetExternalSources]
const StyleSources = ["'self'", "'unsafe-inline'", ...WidgetExternalSources]
const FrameSources = ["'self'", 'blob:']

function buildCsp(directives: Record<string, string[]>): string {
  return Object.entries(directives)
    .map(([directive, values]) => `${directive} ${values.join(' ')}`)
    .join('; ')
}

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
  'img-src': ["'self'", 'data:', 'blob:', 'https:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", ...WidgetExternalSources],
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
