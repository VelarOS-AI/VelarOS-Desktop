import { type ReactElement, Suspense, useEffect, useState } from 'react'

import { RenderErrorBoundary } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
import { rendererIpc } from '@/ipc'
import { hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { createLocalStorageJsonStore } from '@/utils/localStorageStore'

import { renderErrorSelfHealPort } from '@/components/shell/RenderErrorBoundary'
import { useI18n } from '@/i18n/core/I18nContext'

import { CodeViewerFileIcon } from './CodeViewerFileIcon'
import {
  type CodeViewerPreviewRenderer,
  previewRenderers,
  resolvePreviewCandidates,
} from './codeViewerPreviewRegistry'
import type { CodeViewerPreviewFile, CodeViewerPreviewTab } from './codeViewerTypes'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerPreviewPaneProps {
  sessionId: string
  tab: CodeViewerPreviewTab
  /** 降级「用系统默认应用打开」动作（宿主 stage 接 System_OpenPath 链路）。 */
  onOpenExternally?: () => void
}

function PreviewFallbackCard({
  label,
  message,
  onOpenExternally,
  openLabel,
}: {
  label: string
  message: string
  onOpenExternally?: () => void
  openLabel: string
}): ReactElement {
  return (
    <div className={styles.viewerEmpty}>
      <CodeViewerFileIcon fileName={label} size={24} />
      <Text>{label}</Text>
      <Text tone="secondary">{message}</Text>
      {!!onOpenExternally && (
        <Button variant="secondary" onClick={onOpenExternally}>
          {openLabel}
        </Button>
      )}
    </div>
  )
}

const previewDefaults = createLocalStorageJsonStore<Record<string, string>>({
  key: 'velaros.codeViewer.previewDefaults',
  fallback: () => ({}),
  normalize: (value) =>
    value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([, id]) => isString(id)))
      : {},
})

/** 在用户选定提供者后才读取文件。卸载或撤销提供者时丢弃在途结果。 */
function SelectedPreview({
  sessionId,
  tab,
  renderer,
  onOpenExternally,
}: CodeViewerPreviewPaneProps & { renderer: CodeViewerPreviewRenderer }): ReactElement {
  const { t } = useI18n()
  const [file, setFile] = useState<Nullable<CodeViewerPreviewFile>>(null)
  const [failure, setFailure] = useState('')
  const { absolutePath, label, mediaType } = tab
  useEffect(() => {
    let current = true
    setFile(null)
    setFailure('')
    void rendererIpc.chat
      .readLocalAttachmentFile({ sessionId, path: absolutePath, mediaType })
      .then(Result.unwrap)
      .then((data) => {
        if (current) setFile({ ...data, label })
      })
      .catch((error) => {
        if (current) setFailure(AppError.from(error).message)
      })
    return () => {
      current = false
    }
  }, [sessionId, absolutePath, mediaType, label])
  const tooLarge = file && renderer.maxBytes !== undefined && file.size > renderer.maxBytes
  const fallback = (
    <PreviewFallbackCard
      label={label}
      message={
        failure || t(tooLarge ? 'codeViewer.previewTooLarge' : 'codeViewer.previewRenderFailed')
      }
      onOpenExternally={onOpenExternally}
      openLabel={t('codeViewer.previewOpenExternally')}
    />
  )
  if (failure || tooLarge) return fallback
  const loading = (
    <div className={styles.previewLoading} role="status">
      <Text tone="secondary">{t('common.loading')}</Text>
    </div>
  )
  if (!file) return loading
  const Component = renderer.component
  return (
    <div className={styles.previewPaneHost}>
      <RenderErrorBoundary
        scope="code-viewer-preview"
        selfHeal={renderErrorSelfHealPort}
        resetKeys={[file, renderer.id]}
        fallback={() => fallback}
      >
        <Suspense fallback={loading}>
          <Component file={file} failureFallback={fallback} />
        </Suspense>
      </RenderErrorBoundary>
    </div>
  )
}

export function CodeViewerPreviewPane(props: CodeViewerPreviewPaneProps): ReactElement {
  const { tab, onOpenExternally } = props
  const { t } = useI18n()
  const { features, loading } = useFeatureCatalog()
  const [defaults, setDefaults] = useState(() => previewDefaults.read())
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [choose, setChoose] = useState(false)
  const [remember, setRemember] = useState(false)
  const available = previewRenderers.filter(
    (item) => !item.featureId || hasEnabledFeature(features, item.featureId)
  )
  const { candidates, preferred, typeKey } = resolvePreviewCandidates(
    tab.path,
    tab.mediaType ?? '',
    available,
    defaults
  )
  const selection = candidates.find((item) => item.id === selectedId)
  const active = selection ?? preferred ?? (candidates.length === 1 ? candidates[0] : undefined)
  if (loading) return <p role="status">{t('common.loading')}</p>
  if (!candidates.length)
    return (
      <PreviewFallbackCard
        label={tab.label}
        message={t('codeViewer.binaryPreviewUnsupported')}
        openLabel={t('codeViewer.previewOpenExternally')}
        onOpenExternally={onOpenExternally}
      />
    )
  if (candidates.length > 1 && (choose || !active))
    return (
      <div className={styles.viewerEmpty} role="group" aria-label={t('codeViewer.choosePreview')}>
        <Text>{t('codeViewer.choosePreview')}</Text>
        <label>
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />{' '}
          {t('codeViewer.rememberPreview')}
        </label>
        {candidates.map((item) => (
          <Button
            key={item.id}
            variant="secondary"
            onClick={() => {
              if (remember)
                setDefaults(
                  previewDefaults.update((previous) => ({ ...previous, [typeKey]: item.id }))
                )
              setSelectedId(item.id)
              setRemember(false)
              setChoose(false)
            }}
          >
            {t(item.labelKey)}
          </Button>
        ))}
      </div>
    )
  return (
    <>
      {candidates.length > 1 && (
        <Button variant="ghost" size="sm" onClick={() => setChoose(true)}>
          {t('codeViewer.choosePreview')}
        </Button>
      )}
      {active && <SelectedPreview key={active.id} {...props} renderer={active} />}
    </>
  )
}
