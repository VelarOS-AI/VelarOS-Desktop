/**
 * 查看器的内嵌预览渲染器。
 *
 * 按扩展名（首选）/ mediaType（兜底）挑一个渲染器；没有命中的类型走既有降级链（文本 → 二进制提示 →
 * 系统默认应用打开）。重依赖由各渲染器按需加载。
 */
import type { ComponentType, ReactElement } from 'react'

import { toNullable } from '@velaros-ai/velaros/core'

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
  /** 命中的小写扩展名集合（不带点）。 */
  extensions: readonly string[]
  /** 扩展名未命中时的 mediaType 兜底判定（可选）。 */
  matchesMediaType?: (mediaType: string) => boolean
  /** 内嵌渲染的字节上限，超过走降级链（系统默认应用打开）；缺省不设限。 */
  maxBytes?: number
  /** 渲染组件（建议 lazy，由 CodeViewerPreviewPane 以 Suspense + 错误边界托管）。 */
  component: ComponentType<CodeViewerPreviewRendererProps>
}

const PreviewRenderers: readonly CodeViewerPreviewRenderer[] = [
  officePreviewRenderer,
  imagePreviewRenderer,
]

/** 按扩展名（首选）/ mediaType（兜底）解析命中的渲染器；未命中返回 null。 */
export function resolveCodeViewerPreviewRenderer(
  path: string,
  mediaType = ''
): Nullable<CodeViewerPreviewRenderer> {
  const extension = fileExtensionOfPath(path)
  const normalizedMediaType = mediaType.trim().toLowerCase()

  return toNullable(
    PreviewRenderers.find((renderer) => renderer.extensions.includes(extension)) ??
      PreviewRenderers.find((renderer) => renderer.matchesMediaType?.(normalizedMediaType))
  )
}

/** 按 id 取回渲染器（预览选项卡渲染时用）。 */
export function getCodeViewerPreviewRenderer(id: string): Nullable<CodeViewerPreviewRenderer> {
  return toNullable(PreviewRenderers.find((renderer) => renderer.id === id))
}
