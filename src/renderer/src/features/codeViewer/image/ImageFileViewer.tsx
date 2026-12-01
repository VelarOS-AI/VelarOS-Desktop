/** 用浏览器的图片解码器预览文件，随当前预览释放对象地址。 */
import { type ReactElement, useEffect, useState } from 'react'

import type { CodeViewerPreviewRendererProps } from '../codeViewerPreviewRegistry'
import type { CodeViewerPreviewFile } from '../codeViewerTypes'

import { resolveImagePreviewMediaType } from './imagePreviewRenderer'

import styles from '@/styles/features/CodeViewer.module.css'

export default function ImageFileViewer({
  file,
  failureFallback,
}: CodeViewerPreviewRendererProps): Nullable<ReactElement> {
  const [source, setSource] =
    useState<
      Nullable<{
        file: CodeViewerPreviewFile
        url: Nullable<string>
      }>
    >(null)

  useEffect(() => {
    const mediaType = resolveImagePreviewMediaType(file)
    const buffer = new Uint8Array(file.data).buffer
    const url = URL.createObjectURL(new Blob([buffer], { type: mediaType }))
    setSource({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])

  if (source?.file !== file) return null
  if (!source.url) return failureFallback

  return (
    <div className={styles.imagePreview}>
      <img src={source.url} alt={file.label} onError={() => setSource({ file, url: null })} />
    </div>
  )
}
