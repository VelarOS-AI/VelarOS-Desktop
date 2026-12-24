/**
 * 查看器的内嵌预览渲染器。
 *
 * 按扩展名（首选）/ mediaType（兜底）挑一个渲染器；没有命中的类型走既有降级链（文本 → 二进制提示 →
 * 系统默认应用打开）。重依赖由各渲染器按需加载。
 */
import type { ComponentType, ReactElement } from 'react'

import type { MessageKey } from '@/i18n/messages/index'

import { imagePreviewRenderer } from './image/imagePreviewRenderer'
import { officePreviewRenderer } from './office/officePreviewRenderer'
import { fileExtensionOfPath } from './codeViewerPaths'
import type { CodeViewerPreviewFile } from './codeViewerTypes'

export interface CodeViewerPreviewRendererProps {
  file: CodeViewerPreviewFile
  failureFallback: ReactElement
}

export interface CodeViewerPreviewRenderer {
  /** 渲染器 id（预览选项卡上持久引用）。 */
  id: string
  labelKey: MessageKey
  featureId?: string
  /** 命中的小写扩展名集合（不带点）。 */
  extensions: readonly string[]
  /** 扩展名未命中时的 mediaType 兜底判定（可选）。 */
  matchesMediaType?: (mediaType: string) => boolean
  /** 内嵌渲染的字节上限，超过走降级链（系统默认应用打开）；缺省不设限。 */
  maxBytes?: number
  /** 渲染组件（建议 lazy，由 CodeViewerPreviewPane 以 Suspense + 错误边界托管）。 */
  component: ComponentType<CodeViewerPreviewRendererProps>
}

export const previewRenderers: readonly CodeViewerPreviewRenderer[] = [
  imagePreviewRenderer,
  officePreviewRenderer,
]

/** 返回最高匹配层的全部提供者，允许此前为该类型选定且仍匹配的提供者优先。 */
export function resolvePreviewCandidates(
  path: string,
  mediaType: string,
  renderers: readonly CodeViewerPreviewRenderer[],
  defaults: Readonly<Record<string, string>> = {}
) {
  const extension = fileExtensionOfPath(path)
  const mime = (mediaType.split(';')[0] ?? '').trim().toLowerCase()
  const extKey = `ext:${extension}`
  const mimeKey = `mime:${mime}`
  const byExtension = extension
    ? renderers.filter((item) => item.extensions.includes(extension))
    : []
  const byMime = mime ? renderers.filter((item) => item.matchesMediaType?.(mime)) : []
  const matches = [...new Set([...byExtension, ...byMime])]
  const preferred =
    matches.find((item) => item.id === defaults[extKey]) ??
    byMime.find((item) => item.id === defaults[mimeKey])
  const candidates = byExtension.length ? byExtension : byMime
  if (preferred && !candidates.includes(preferred)) candidates.push(preferred)
  candidates.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { candidates, preferred, typeKey: byExtension.length ? extKey : mimeKey }
}
