/** 注册 Chromium 可在图片元素内解码的文件格式。 */
import { lazy } from 'react'

import { fileExtensionOfPath } from '../codeViewerPaths'
import type { CodeViewerPreviewRenderer } from '../codeViewerPreviewRegistry'
import type { CodeViewerPreviewFile } from '../codeViewerTypes'

const ImageMediaTypes = new Map([
  ['apng', 'image/apng'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['gif', 'image/gif'],
  ['ico', 'image/vnd.microsoft.icon'],
  ['jfif', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['jpg', 'image/jpeg'],
  ['png', 'image/png'],
  ['svg', 'image/svg+xml'],
  ['webp', 'image/webp'],
])
const SupportedImageMediaTypes = new Set([...ImageMediaTypes.values(), 'image/x-icon'])

export const imagePreviewRenderer: CodeViewerPreviewRenderer = {
  id: 'image',
  labelKey: 'codeViewer.imagePreview',
  extensions: [...ImageMediaTypes.keys()],
  matchesMediaType: (mediaType) => SupportedImageMediaTypes.has(mediaType),
  component: lazy(async () => import('./ImageFileViewer')),
}

export function resolveImagePreviewMediaType(file: CodeViewerPreviewFile): string {
  // 附件读取未指定 MIME 时返回 application/octet-stream，SVG 预览需要明确的类型。
  return ImageMediaTypes.get(fileExtensionOfPath(file.path)) ?? file.mediaType
}
