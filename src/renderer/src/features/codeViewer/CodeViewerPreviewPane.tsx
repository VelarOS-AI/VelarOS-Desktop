/**
 * 预览选项卡宿主 pane：按 rendererId 从注册表取拓展渲染器托管渲染。
 *
 * 降级链（任一环失败都落到降级卡 = 提示 + 「用系统默认应用打开」）：
 *   读取失败(tab.file 为 null) / 注册器缺失 / 超过 maxBytes / 渲染抛错(错误边界)。
 * 内核不认具体格式:渲染组件、匹配规则全部来自 codeViewerPreviewRegistry 注册器。
 */
import { type ReactElement, type ReactNode, Suspense } from 'react'

import { RenderErrorBoundary } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isPresent } from '@velaros-ai/velaros/core'

import { renderErrorSelfHealPort } from '@/components/shell/RenderErrorBoundary'
import { useI18n } from '@/i18n/core/I18nContext'

import { getCodeViewerPreviewRenderer } from './codeViewerPreviewRegistry'
import type { CodeViewerPreviewTab } from './codeViewerTypes'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerPreviewPaneProps {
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
      <FileTypeIcon fileName={label} size={24} />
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

export function CodeViewerPreviewPane({
  tab,
  onOpenExternally,
}: CodeViewerPreviewPaneProps): ReactElement {
  const { t } = useI18n()
  const openLabel = t('codeViewer.previewOpenExternally')
  const renderer = getCodeViewerPreviewRenderer(tab.rendererId)

  const fallbackCard = (message: string): ReactElement => (
    <PreviewFallbackCard
      label={tab.label}
      message={message}
      onOpenExternally={onOpenExternally}
      openLabel={openLabel}
    />
  )

  if (!tab.file) return fallbackCard(tab.loadError || t('codeViewer.previewRenderFailed'))
  if (!renderer) return fallbackCard(t('codeViewer.previewRenderFailed'))
  if (isPresent(renderer.maxBytes) && tab.file.size > renderer.maxBytes)
    return fallbackCard(t('codeViewer.previewTooLarge'))

  const RendererComponent = renderer.component
  const failureFallback = fallbackCard(t('codeViewer.previewRenderFailed'))
  const loading: ReactNode = (
    <div className={styles.previewLoading} role="status">
      <Text tone="secondary">{t('common.loading')}</Text>
    </div>
  )

  return (
    <div className={styles.previewPaneHost}>
      <RenderErrorBoundary
        scope="code-viewer-preview"
        selfHeal={renderErrorSelfHealPort}
        resetKeys={[tab.file]}
        fallback={() => failureFallback}
      >
        <Suspense fallback={loading}>
          <RendererComponent file={tab.file} failureFallback={failureFallback} />
        </Suspense>
      </RenderErrorBoundary>
    </div>
  )
}
