import type { Plugin } from 'vite'

const WidgetCdnSources = [
  'https://esm.sh',
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
]
const ScriptSources = ["'self'", "'unsafe-inline'", ...WidgetCdnSources]
const StyleSources = ["'self'", "'unsafe-inline'", ...WidgetCdnSources]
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
  'connect-src': ["'self'", 'ws:', 'wss:', 'http:', 'https:', ...WidgetCdnSources],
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
  'connect-src': ["'self'", ...WidgetCdnSources],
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
