import { type ReactElement, useEffect, useState } from 'react'
import {
  ArchiveBoxIcon,
  ArrowsClockwiseIcon,
  ClockCounterClockwiseIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  FolderOpenIcon,
  ListChecksIcon,
  NotePencilIcon,
  PlayIcon,
  XIcon,
} from '@phosphor-icons/react'
import type {
  BrowserRecipeDryRunSummary,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem,
} from '@velaros-ai/browser/core/contracts'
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
} from '../../../../hooks/chat/browser/browserWorkspaceArtifactsPanelModel'
import { useBrowserWorkspaceArtifactsPanel } from '../../../../hooks/chat/browser/useBrowserWorkspaceArtifactsPanel'

import styles from '../../../../styles/components/chat/browser/panels/BrowserWorkspaceArtifactsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

/** 把干跑结论摊成预览区的几行纯文本；步骤只列前若干条，够判断命中即可。 */
function formatDryRunSummary(
  summary: BrowserRecipeDryRunSummary,
  t: ReturnType<typeof useI18n>['t']
): string {
  const header = [
    summary.title || summary.path,
    summary.url,
    t('browser.workspaceArtifactsDryRunCounts', {
      ready: summary.readyStepCount,
      total: summary.executableStepCount,
      skipped: summary.skippedStepCount,
    }),
  ]
  const missing = isEmpty(summary.missingInputs)
    ? []
    : [
        t('browser.workspaceArtifactsDryRunMissingInputs', {
          names: summary.missingInputs.map((input) => input.name).join(', '),
        }),
      ]
  const steps = summary.steps
    .slice(0, 20)
    .map((step) => `${step.status} · ${step.kind} · ${step.message}`)

  return [...header, ...missing, ...steps].filter((line) => !!line).join('\n')
}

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
  const [activeKind, setActiveKind] = useState<BrowserWorkspaceArtifactKind>('page')
  const [previewTitle, setPreviewTitle] = useState('')
  const [previewText, setPreviewText] = useState('')
  const [dryRunningPath, setDryRunningPath] = useState<Nullable<string>>(null)

  /**
   * 干跑 recipe：直接调执行器，结果落在同一块预览区。
   *
   * 从前这个按钮往聊天输入框里塞一句「请对 X 执行 browser:run_recipe_skeleton，dryRun=true」——
   * 那个工具名在收门面之后已经不存在，模型只能靠猜。现在按钮与执行器之间是编译期关系。
   */
  const handleDryRun = useMemoizedFn(async (artifact: BrowserWorkspaceArtifactListItem) => {
    setDryRunningPath(artifact.relativePath)
    setPreviewTitle(artifact.name)
    setPreviewText(t('browser.workspaceArtifactsDryRunRunning'))
    try {
      const summary = await panel.dryRunRecipe(artifact.relativePath)
      setPreviewText(
        summary ? formatDryRunSummary(summary, t) : t('browser.workspaceArtifactsDryRunFailed')
      )
    } finally {
      setDryRunningPath(null)
    }
  })

  const handlePreview = useMemoizedFn(async (artifact: BrowserWorkspaceArtifactListItem) => {
    const kindLabel = t(BrowserWorkspaceArtifactKindLabelKeys[artifact.kind])
    setPreviewTitle(artifact.name)

    if (artifact.kind === 'recipe') {
      const preview = await panel.loadRecipePreview(artifact.relativePath)
      if (!preview) {
        setPreviewText(t('browser.workspaceArtifactsPreviewUnavailable'))
        return
      }

      setPreviewText(
        [preview.title, preview.url, preview.summary, `${preview.stepCount} steps`].join('\n')
      )
      return
    }

    setPreviewText([kindLabel, artifact.name, artifact.relativePath].join('\n'))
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
  const siteLabel = panel.overview?.manifest.siteOrigin ?? panel.overview?.browserContext.url ?? ''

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
                <Button size="sm" variant="ghost" onClick={() => void handlePreview(artifact)}>
                  {artifact.kind === 'recipe'
                    ? t('browser.workspaceArtifactsPreview')
                    : t('browser.workspaceArtifactsDetails')}
                </Button>
                {artifact.kind === 'recipe' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!dryRunningPath}
                    onClick={() => void handleDryRun(artifact)}
                  >
                    <PlayIcon size={14} />
                    {dryRunningPath === artifact.relativePath
                      ? t('browser.workspaceArtifactsDryRunRunning')
                      : t('browser.workspaceArtifactsDryRun')}
                  </Button>
                )}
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
    case 'page':
      return <FileTextIcon size={size} />
    case 'recipe':
      return <ListChecksIcon size={size} />
    case 'extract':
      return <ArchiveBoxIcon size={size} />
    case 'note':
      return <NotePencilIcon size={size} />
    case 'run':
      return <ClockCounterClockwiseIcon size={size} />
    case 'download':
      return <DownloadSimpleIcon size={size} />
  }
}
