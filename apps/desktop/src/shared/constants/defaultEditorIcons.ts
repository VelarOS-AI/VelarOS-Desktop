import { toNullable } from '@velaros-ai/core'
import type { SystemDefaultEditorId } from '@velaros-ai/system-tools/contracts'

import { VelarSailIconDataUrl } from './brandIcon'

interface EditorIconPalette {
  bg: string
  fg: string
  mark: string
  accent?: string
}

function createEditorIconDataUrl({ bg, fg, mark, accent }: EditorIconPalette): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="${bg}"/>
  ${accent ? `<path d="M9 49 49 9h6v6L15 55H9z" fill="${accent}" opacity=".9"/>` : ''}
  <rect x="4" y="4" width="56" height="56" rx="12" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="2"/>
  <text x="32" y="38" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="${mark.length > 1 ? 21 : 28}" font-weight="700" fill="${fg}">${mark}</text>
</svg>`

  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export const SystemDefaultEditorIconDataUrls: Partial<Record<SystemDefaultEditorId, string>> = {
  'velaros-light': VelarSailIconDataUrl,
  'visual-studio-code': createEditorIconDataUrl({
    bg: '#007acc',
    fg: '#ffffff',
    mark: 'VS',
  }),
  cursor: createEditorIconDataUrl({
    bg: '#111111',
    fg: '#ffffff',
    mark: 'C',
  }),
  windsurf: createEditorIconDataUrl({
    bg: '#0f766e',
    fg: '#ffffff',
    mark: 'W',
    accent: '#5eead4',
  }),
  trae: createEditorIconDataUrl({
    bg: '#4c1d95',
    fg: '#ffffff',
    mark: 'T',
    accent: '#a78bfa',
  }),
  zed: createEditorIconDataUrl({
    bg: '#111827',
    fg: '#ffffff',
    mark: 'Z',
  }),
  webstorm: createEditorIconDataUrl({
    bg: '#0f172a',
    fg: '#ffffff',
    mark: 'WS',
    accent: '#00cdd7',
  }),
  'sublime-text': createEditorIconDataUrl({
    bg: '#ff8a00',
    fg: '#111111',
    mark: 'S',
    accent: '#ffd166',
  }),
}

export function getSystemDefaultEditorIconDataUrl(id: SystemDefaultEditorId): Nullable<string> {
  return toNullable(SystemDefaultEditorIconDataUrls[id])
}
