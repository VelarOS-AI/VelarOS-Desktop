import { useEffect, useRef, useState } from 'react'

import { DesktopFeatureIds, isFeatureEnabled } from '@/features/features/featureAvailability'
import { featureViewUrl } from '@/features/features/featureViews'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/FeatureView.module.css'

import type { CodeViewerPreviewRendererProps } from '../codeViewerPreviewRegistry'
import { resolveOfficePreviewKind } from './officePreviewShared'

/** 已验证的官方预览器在独立来源接收本次选中的文档，文件路径留在宿主。 */
export default function OfficeFileViewer({
  file,
  failureFallback,
}: CodeViewerPreviewRendererProps) {
  const { features } = useFeatureCatalog()
  const { locale } = useI18n()
  const frame = useRef<HTMLIFrameElement>(null)
  const [loadedFrame, setLoadedFrame] = useState<Nullable<HTMLIFrameElement>>(null)
  const [failed, setFailed] = useState(false)
  const feature = features.find(
    (item) =>
      item.id === DesktopFeatureIds.office &&
      item.distributionId === 'office' &&
      isFeatureEnabled(item)
  )
  const src =
    feature?.generation && featureViewUrl(feature.generation, 'resources/office/preview/index.html')
  const origin = `velaros-feature://${feature?.generation}`
  const kind = resolveOfficePreviewKind(file.path, file.mediaType)
  useEffect(() => {
    setFailed(false)
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin === origin &&
        event.source === frame.current?.contentWindow &&
        event.data?.type === 'velaros:office-preview-failed'
      )
        setFailed(true)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [origin, file])
  useEffect(() => {
    if (!kind || !loadedFrame || loadedFrame !== frame.current) return
    const buffer = new Uint8Array(file.data).buffer
    loadedFrame.contentWindow?.postMessage(
      { type: 'velaros:office-preview', buffer, kind, label: file.label, locale },
      origin,
      [buffer]
    )
  }, [loadedFrame, file.data, file.label, kind, locale, origin])
  if (!src || !kind || failed) return failureFallback
  return (
    <iframe
      key={`${src}/${file.path}`}
      ref={frame}
      className={styles.frame}
      title={file.label}
      sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer"
      src={src}
      onLoad={(event) => setLoadedFrame(event.currentTarget)}
      onError={() => setFailed(true)}
    />
  )
}
