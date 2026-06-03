import { cjk } from '@streamdown/cjk'
import { code } from '@streamdown/code'
import { math } from '@streamdown/math'
import type { ControlsConfig, LinkSafetyConfig, PluginConfig } from 'streamdown'

export type MessageStreamdownMode = 'static' | 'streaming'

export const MESSAGE_STREAMDOWN_PLUGINS = {
  cjk,
  code,
  math,
} satisfies PluginConfig

export const MESSAGE_STREAMDOWN_CONTROLS = {
  code: {
    copy: true,
    download: true,
  },
  mermaid: false,
  table: {
    copy: true,
    download: true,
    fullscreen: true,
  },
} satisfies ControlsConfig

export const MESSAGE_STREAMDOWN_LINK_SAFETY = {
  enabled: false,
} satisfies LinkSafetyConfig

export function resolveMessageStreamdownMode({
  isStreaming,
}: {
  isStreaming: boolean
}): MessageStreamdownMode {
  return isStreaming ? 'streaming' : 'static'
}
