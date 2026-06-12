import { type ReactElement, useState } from 'react'
import { ArrowsClockwiseIcon, FolderOpenIcon, PlayIcon, XIcon } from '@phosphor-icons/react'

import type { BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'

import { useBrowserWorkspaceArtifactsPanel } from '@hooks/chat/browser/useBrowserWorkspaceArtifactsPanel'
import { useMemoizedFn } from '@hooks/generic'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/browser/panels/BrowserWorkspaceArtifactsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

const TabKinds: BrowserWorkspaceArtifactKind[] = ['recipe', 'run', 'page', 'extract']

interface BrowserWorkspaceArtifactsPanelProps {
  sessionId: string
  isOpen: boolean
  onClose: () => void
  onDryRunRecipe?: (relativePath: string) => void
}

export function BrowserWorkspaceArtifactsPanel({
  sessionId,
  isOpen,
  onClose,
  onDryRunRecipe,
}: BrowserWorkspaceArtifactsPanelProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const panel = useBrowserWorkspaceArtifactsPanel({ sessionId, enabled: isOpen })
  const [activeKind, setActiveKind] = useState<BrowserWorkspaceArtifactKind>('recipe')
  const [previewText, setPreviewText] = useState('')

  const handlePreview = useMemoizedFn(async (artifact: BrowserWorkspaceArtifactListItem) => {
    if (artifact.kind === 'recipe') {
      const preview = await panel.loadRecipePreview(artifact.relativePath)
      if (!preview) {
        setPreviewText('Preview unavailable.')
        return
      }

      setPreviewText(
        [preview.title, preview.url, preview.summary, `${preview.stepCount} steps`].join('\n')
      )
      return
    }

    setPreviewText(artifact.relativePath)
  })

  if (!isOpen) return null

  const items = panel.artifactsByKind[activeKind] ?? []

  return (
    <aside className={cx('panel')} aria-label={t('browser.workspaceArtifacts')}>
      <header className={cx('header')}>
        <div className={cx('titleRow')}>
          <FolderOpenIcon size={16} />
          <Text>{t('browser.workspaceArtifacts')}</Text>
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
          <IconButton label="Close" size="icon-sm" variant="ghost" onClick={onClose}>
            <XIcon size={14} />
          </IconButton>
        </div>
      </header>

      <div className={cx('tabs')}>
        {TabKinds.map((kind) => (
          <button
            key={kind}
            type="button"
            className={cx('tab', activeKind === kind && 'tabActive')}
            onClick={() => setActiveKind(kind)}
          >
            {kind}
            <span className={cx('tabCount')}>{panel.artifactsByKind[kind]?.length ?? 0}</span>
          </button>
        ))}
      </div>

      <div className={cx('body')}>
        {panel.error ? <Text className={cx('error')}>{panel.error}</Text> : null}
        {panel.isLoading ? <Text className={cx('muted')}>…</Text> : null}
        {!panel.isLoading && items.isEmpty ? (
          <Text className={cx('muted')}>{t('browser.workspaceArtifactsEmpty')}</Text>
        ) : null}

        <ul className={cx('list')}>
          {items.map((artifact) => (
            <li key={artifact.relativePath} className={cx('item')}>
              <Text className={cx('itemName')}>{artifact.name}</Text>
              <Text className={cx('itemPath')}>{artifact.relativePath}</Text>
              <div className={cx('itemActions')}>
                <Button size="sm" variant="ghost" onClick={() => void handlePreview(artifact)}>
                  {t('browser.workspaceArtifactsPreview')}
                </Button>
                {artifact.kind === 'recipe' && onDryRunRecipe ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onDryRunRecipe(artifact.relativePath)}
                  >
                    <PlayIcon size={14} />
                    {t('browser.workspaceArtifactsDryRun')}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        {previewText ? (
          <pre className={cx('preview')}>{previewText}</pre>
        ) : null}
      </div>
    </aside>
  )
}
