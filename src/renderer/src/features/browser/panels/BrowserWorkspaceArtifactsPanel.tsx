import { type ReactElement, useEffect, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  CameraIcon,
  FileIcon,
  FilePdfIcon,
  FilmStripIcon,
  FolderOpenIcon,
  PulseIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem } from '@velaros/ipc'
import { isEmpty } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { CopyButton } from '@velaros-ai/ui/product/buttons/CopyButton'

import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'

import {
  BrowserWorkspaceArtifactKindLabelKeys,
  BrowserWorkspaceArtifactPanelKinds,
} from '../hooks/browserWorkspaceArtifactsPanelModel'
import { useBrowserWorkspaceArtifactsPanel } from '../hooks/useBrowserWorkspaceArtifactsPanel'

import styles from './BrowserWorkspaceArtifactsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

interface BrowserWorkspaceArtifactsPanelProps {
  sessionId: string
  isOpen: boolean
  onClose: () => void
  onRequestedPathConsumed?: () => void
  requestedPath?: LooseOptional<string>
}

export function BrowserWorkspaceArtifactsPanel({
  sessionId,
  isOpen,
  onClose,
  onRequestedPathConsumed,
  requestedPath = null,
}: BrowserWorkspaceArtifactsPanelProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const panel = useBrowserWorkspaceArtifactsPanel({ sessionId, enabled: isOpen })
  const loadFilePreview = panel.loadFilePreview
  const [activeKind, setActiveKind] = useState<BrowserWorkspaceArtifactKind>('screenshot')
  const [previewTitle, setPreviewTitle] = useState('')
  const [previewText, setPreviewText] = useState('')

  const handlePreview = useMemoizedFn((artifact: BrowserWorkspaceArtifactListItem) => {
    setPreviewTitle(artifact.name)
    setPreviewText(
      [
        t(BrowserWorkspaceArtifactKindLabelKeys[artifact.kind]),
        artifact.name,
        artifact.relativePath,
      ].join('\n')
    )
  })

  useEffect(() => {
    const path = requestedPath?.trim()
    if (!isOpen || !path) return

    let cancelled = false
    const fileName = path.split(/[\\/]/).at(-1) || path
    setPreviewTitle(fileName)
    setPreviewText('')
    void loadFilePreview(path)
      .then((file) => {
        if (cancelled || !file) return

        setPreviewText(
          file.truncated
            ? `${file.content}\n\n… 已省略 ${file.totalChars - file.returnedChars} 个字符`
            : file.content
        )
      })
      .finally(() => {
        if (!cancelled) onRequestedPathConsumed?.()
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, loadFilePreview, onRequestedPathConsumed, requestedPath])

  if (!isOpen) return null

  const items = panel.artifactsByKind[activeKind] ?? []
  const activeKindLabel = t(BrowserWorkspaceArtifactKindLabelKeys[activeKind])
  const totalArtifacts = panel.overview?.artifacts.length ?? 0
  const siteLabel = panel.overview?.browserContext.url ?? ''

  return (
    <aside className={cx('panel')} aria-label={t('browser.workspaceArtifacts')}>
      <header className={cx('header')}>
        <div className={cx('titleStack')}>
          <div className={cx('titleRow')}>
            <FolderOpenIcon size={16} />
            <Text>{t('browser.workspaceArtifacts')}</Text>
          </div>
          <Text className={cx('panelMeta')}>
            {siteLabel
              ? `${siteLabel} · ${t('browser.workspaceArtifactsCount', { count: totalArtifacts })}`
              : t('browser.workspaceArtifactsCount', { count: totalArtifacts })}
          </Text>
        </div>
        <div className={cx('headerActions')}>
          <IconButton
            label={t('browser.workspaceArtifactsRefresh')}
            size="icon-sm"
            variant="ghost"
            disabled={panel.isLoading}
            onClick={() => void panel.refresh()}
          >
            <ArrowsClockwiseIcon size={14} />
          </IconButton>
          <IconButton label={t('common.close')} size="icon-sm" variant="ghost" onClick={onClose}>
            <XIcon size={14} />
          </IconButton>
        </div>
      </header>

      <div className={cx('tabs')}>
        {BrowserWorkspaceArtifactPanelKinds.map((kind) => (
          <button
            key={kind}
            type="button"
            className={cx('tab', activeKind === kind && 'tabActive')}
            title={t(BrowserWorkspaceArtifactKindLabelKeys[kind])}
            aria-label={t('browser.workspaceArtifactKindTabLabel', {
              kind: t(BrowserWorkspaceArtifactKindLabelKeys[kind]),
              count: panel.artifactsByKind[kind]?.length ?? 0,
            })}
            onClick={() => setActiveKind(kind)}
          >
            <span className={cx('tabIcon')}>{renderArtifactKindIcon(kind, 14)}</span>
            <span className={cx('tabLabel')}>{t(BrowserWorkspaceArtifactKindLabelKeys[kind])}</span>
            <span className={cx('tabCount')}>{panel.artifactsByKind[kind]?.length ?? 0}</span>
          </button>
        ))}
      </div>

      <div className={cx('body')}>
        {!!panel.error && <Text className={cx('error')}>{panel.error}</Text>}
        {panel.isLoading && <Text className={cx('muted')}>…</Text>}
        {!panel.isLoading && isEmpty(items) && (
          <Text className={cx('muted')}>
            {totalArtifacts > 0
              ? t('browser.workspaceArtifactsKindEmpty', { kind: activeKindLabel })
              : t('browser.workspaceArtifactsEmpty')}
          </Text>
        )}

        <ul className={cx('list')}>
          {items.map((artifact) => (
            <li key={artifact.relativePath} className={cx('item')}>
              <div className={cx('itemHeader')}>
                <span className={cx('itemKind')}>
                  {renderArtifactKindIcon(artifact.kind, 13)}
                  {t(BrowserWorkspaceArtifactKindLabelKeys[artifact.kind])}
                </span>
                <CopyButton
                  value={artifact.relativePath}
                  label={t('browser.workspaceArtifactsCopyPath')}
                  copiedLabel={t('browser.workspaceArtifactsCopiedPath')}
                  className={cx('copyButton')}
                />
              </div>
              <Text className={cx('itemName')}>{artifact.name}</Text>
              <Text className={cx('itemPath')}>{artifact.relativePath}</Text>
              <div className={cx('itemActions')}>
                <Button size="sm" variant="ghost" onClick={() => handlePreview(artifact)}>
                  {t('browser.workspaceArtifactsDetails')}
                </Button>
              </div>
            </li>
          ))}
        </ul>

        {!!(previewTitle || previewText) && (
          <section className={cx('previewPanel')}>
            <Text className={cx('previewTitle')}>
              {previewTitle || t('browser.workspaceArtifactsPreviewTitle')}
            </Text>
            <pre className={cx('preview')}>{previewText}</pre>
          </section>
        )}
      </div>
    </aside>
  )
}

function renderArtifactKindIcon(kind: BrowserWorkspaceArtifactKind, size: number): ReactElement {
  switch (kind) {
    case 'screenshot':
      return <CameraIcon size={size} />
    case 'export':
      return <FilePdfIcon size={size} />
    case 'recording':
      return <FilmStripIcon size={size} />
    case 'diagnostic':
      return <PulseIcon size={size} />
    case 'file':
      return <FileIcon size={size} />
  }
}
