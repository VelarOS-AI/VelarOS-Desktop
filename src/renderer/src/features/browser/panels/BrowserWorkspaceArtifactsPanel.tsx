import { type ReactElement, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import { CameraIcon } from '@phosphor-icons/react/dist/csr/Camera'
import { FileIcon } from '@phosphor-icons/react/dist/csr/File'
import { FilePdfIcon } from '@phosphor-icons/react/dist/csr/FilePdf'
import { FilmStripIcon } from '@phosphor-icons/react/dist/csr/FilmStrip'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PulseIcon } from '@phosphor-icons/react/dist/csr/Pulse'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { CopyButton } from '@velaros-ai/ui/product/buttons/CopyButton'
import { isEmpty, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import {
  BrowserWorkspaceArtifactKindLabelKeys,
  BrowserWorkspaceArtifactPanelKinds,
  formatBrowserArtifactSize,
  formatBrowserArtifactTime,
  isBrowserArtifactImage,
  isBrowserArtifactText,
} from '../hooks/browserWorkspaceArtifactsPanelModel'
import { useBrowserWorkspaceArtifactsPanel } from '../hooks/useBrowserWorkspaceArtifactsPanel'
import { useSessionLocalImage } from '../hooks/useSessionLocalImage'

import styles from '@/styles/features/browser/panels/BrowserWorkspaceArtifactsPanel.module.css'

const cx = StyleUtils.bindCx(styles)
const log = Log.tag('BrowserWorkspaceArtifactsPanel')

/** 缩略图提前多远开始读：快滚到时就读好。 */
const ThumbnailPreloadMargin = '240px'

interface BrowserWorkspaceArtifactsPanelProps {
  sessionId: string
  onRequestedPathConsumed?: () => void
  requestedPath?: LooseOptional<string>
}

interface TextPreview {
  path: string
  content: string
  omittedChars: number
}

/**
 * 「已保存内容」窗口：这个网站的工作区里存下的东西。左边按种类分，截图摆成缩略图墙，别的一行一个；
 * 选中一项右边预览（图看大图，文字看内容），能打开、在文件夹中显示、复制路径。新的在前。
 * 放在独立窗口里（portal 进去），剪贴板用这个窗口自己的。
 */
export function BrowserWorkspaceArtifactsPanel({
  sessionId,
  onRequestedPathConsumed,
  requestedPath = null,
}: BrowserWorkspaceArtifactsPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const panel = useBrowserWorkspaceArtifactsPanel({ sessionId, enabled: true })
  const loadFilePreview = panel.loadFilePreview
  const rootRef = useRef<HTMLDivElement>(null)
  const [activeKind, setActiveKind] = useState<BrowserWorkspaceArtifactKind>('screenshot')
  const [selectedPath, setSelectedPath] = useState<Nullable<string>>(null)
  const [textPreview, setTextPreview] = useState<Nullable<TextPreview>>(null)
  const [actionError, setActionError] = useState<Nullable<string>>(null)

  const artifacts = useMemo(() => panel.overview?.artifacts ?? [], [panel.overview?.artifacts])
  const items = panel.artifactsByKind[activeKind] ?? []
  const selected = useMemo(
    () =>
      toNullable(
        artifacts.find(
          (artifact) => artifact.path === selectedPath || artifact.relativePath === selectedPath
        )
      ),
    [artifacts, selectedPath]
  )
  const site = panel.overview?.browserContext
  const workspaceRoot = toNullable(site?.workspaceRoot)

  // 聊天里点了站点文件的链接：列表到了再切到它那一类、选中它；列表里没有的按文字读
  const listSettled = !!panel.overview || !!panel.error
  useEffect(() => {
    const path = requestedPath?.trim()
    if (!path || !listSettled) return
    const artifact = artifacts.find(
      (candidate) => candidate.relativePath === path || candidate.path === path
    )
    if (artifact) setActiveKind(artifact.kind)
    setSelectedPath(path)
    onRequestedPathConsumed?.()
  }, [artifacts, listSettled, onRequestedPathConsumed, requestedPath])

  // 选中的是文字（或者列表里没有、只能按文字读的请求路径）：读出来预览
  const previewPath = selected
    ? isBrowserArtifactText(selected.name)
      ? selected.path
      : null
    : selectedPath
  useEffect(() => {
    setTextPreview(null)
    if (!previewPath) return undefined
    let cancelled = false
    void loadFilePreview(previewPath).then((file) => {
      if (cancelled || !file) return
      setTextPreview({
        path: previewPath,
        content: file.content,
        omittedChars: file.truncated ? file.totalChars - file.returnedChars : 0,
      })
    })
    return () => {
      cancelled = true
    }
  }, [loadFilePreview, previewPath])

  const runAction = useMemoizedFn(async (action: () => Promise<unknown>): Promise<void> => {
    setActionError(null)
    try {
      await action()
    } catch (error) {
      log.debug('已保存内容的操作失败', { error: AppError.getMessage(error) })
      setActionError(AppError.getMessage(error))
    }
  })
  const openPath = (path: string): Promise<void> =>
    runAction(async () => Result.unwrap(await rendererIpc.system.openPath(sessionId, path)))
  const revealPath = (path: string): Promise<void> =>
    runAction(async () => Result.unwrap(await rendererIpc.system.revealPath(sessionId, path)))
  // 在独立窗口里：用这个窗口的剪贴板，主窗口没聚焦时写不进去
  const copyText = (text: string): Promise<void> =>
    (rootRef.current?.ownerDocument.defaultView ?? window).navigator.clipboard.writeText(text)

  const siteLabel = site?.url ?? ''
  const countLabel = t('browser.workspaceArtifactsCount', { count: artifacts.length })

  return (
    <div ref={rootRef} className={cx('window')} aria-label={t('browser.workspaceArtifacts')}>
      <header className={cx('header')}>
        <div className={cx('titleStack')}>
          <div className={cx('titleRow')}>
            <FolderOpenIcon size={16} />
            <Text className={cx('title')}>{t('browser.workspaceArtifacts')}</Text>
          </div>
          <Text className={cx('meta')} title={siteLabel}>
            {siteLabel ? `${siteLabel} · ${countLabel}` : countLabel}
          </Text>
        </div>
        <div className={cx('headerActions')}>
          <IconButton
            label={t('browser.workspaceArtifactsOpenFolder')}
            title={t('browser.workspaceArtifactsOpenFolder')}
            size="icon-sm"
            variant="ghost"
            disabled={!workspaceRoot}
            onClick={() => {
              if (workspaceRoot) void openPath(workspaceRoot)
            }}
          >
            <FolderSimpleIcon size={15} />
          </IconButton>
          <IconButton
            label={t('browser.workspaceArtifactsRefresh')}
            title={t('browser.workspaceArtifactsRefresh')}
            size="icon-sm"
            variant="ghost"
            disabled={panel.isLoading}
            onClick={() => void panel.refresh()}
          >
            <ArrowsClockwiseIcon size={15} />
          </IconButton>
        </div>
      </header>

      <div className={cx('main')}>
        <nav className={cx('kinds')} aria-label={t('browser.workspaceArtifacts')}>
          {BrowserWorkspaceArtifactPanelKinds.map((kind) => {
            const count = panel.artifactsByKind[kind]?.length ?? 0
            return (
              <button
                key={kind}
                type="button"
                className={cx('kind')}
                data-active={activeKind === kind}
                aria-pressed={activeKind === kind}
                aria-label={t('browser.workspaceArtifactKindTabLabel', {
                  kind: t(BrowserWorkspaceArtifactKindLabelKeys[kind]),
                  count,
                })}
                onClick={() => setActiveKind(kind)}
              >
                <span className={cx('kindIcon')}>{renderArtifactKindIcon(kind, 15)}</span>
                <span className={cx('kindLabel')}>
                  {t(BrowserWorkspaceArtifactKindLabelKeys[kind])}
                </span>
                <span className={cx('kindCount')}>{count}</span>
              </button>
            )
          })}
        </nav>

        <section className={cx('content')}>
          {!!(panel.error || actionError) && (
            <Text className={cx('error')}>{actionError ?? panel.error}</Text>
          )}
          {!panel.isLoading && isEmpty(items) && (
            <div className={cx('empty')}>
              {renderArtifactKindIcon(activeKind, 28)}
              <Text>
                {isEmpty(artifacts)
                  ? t('browser.workspaceArtifactsEmpty')
                  : t('browser.workspaceArtifactsKindEmpty', {
                      kind: t(BrowserWorkspaceArtifactKindLabelKeys[activeKind]),
                    })}
              </Text>
            </div>
          )}
          {activeKind === 'screenshot' ? (
            <ul className={cx('grid')}>
              {items.map((artifact) => (
                <li key={artifact.path}>
                  <ArtifactCard
                    sessionId={sessionId}
                    artifact={artifact}
                    locale={locale}
                    selected={selected?.path === artifact.path}
                    onSelect={() => setSelectedPath(artifact.path)}
                    onOpen={() => void openPath(artifact.path)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <ul className={cx('rows')}>
              {items.map((artifact) => (
                <li key={artifact.path}>
                  <button
                    type="button"
                    className={cx('row')}
                    data-selected={selected?.path === artifact.path}
                    onClick={() => setSelectedPath(artifact.path)}
                    onDoubleClick={() => void openPath(artifact.path)}
                  >
                    <span className={cx('rowIcon')}>
                      {renderArtifactKindIcon(artifact.kind, 16)}
                    </span>
                    <span className={cx('rowText')}>
                      <Text className={cx('rowName')}>{artifact.name}</Text>
                      <Text className={cx('rowPath')}>{artifact.relativePath}</Text>
                    </span>
                    <Text className={cx('rowMeta')}>
                      {[
                        formatBrowserArtifactTime(artifact.modifiedAt, locale),
                        formatBrowserArtifactSize(artifact.size),
                      ]
                        .filter((part) => !!part)
                        .join(' · ')}
                    </Text>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {!!selectedPath && (
          <aside className={cx('preview')} aria-label={selected?.name ?? selectedPath}>
            <div className={cx('previewHeader')}>
              <div className={cx('previewTitleStack')}>
                <Text className={cx('previewTitle')}>
                  {selected?.name ?? selectedPath.split(/[\\/]/u).at(-1)}
                </Text>
                {!!selected && (
                  <Text className={cx('previewMeta')}>
                    {[
                      formatBrowserArtifactTime(selected.modifiedAt, locale),
                      formatBrowserArtifactSize(selected.size),
                    ]
                      .filter((part) => !!part)
                      .join(' · ')}
                  </Text>
                )}
              </div>
              <IconButton
                label={t('common.close')}
                size="icon-sm"
                variant="ghost"
                onClick={() => setSelectedPath(null)}
              >
                <XIcon size={14} />
              </IconButton>
            </div>
            <div className={cx('previewBody')}>
              {selected && isBrowserArtifactImage(selected.name) ? (
                <ArtifactImagePreview
                  sessionId={sessionId}
                  artifact={selected}
                  onOpen={() => void openPath(selected.path)}
                />
              ) : textPreview ? (
                <pre className={cx('previewText')}>
                  {textPreview.content}
                  {textPreview.omittedChars > 0 &&
                    `\n\n${t('browser.workspaceArtifactsTruncated', { count: textPreview.omittedChars })}`}
                </pre>
              ) : (
                <div className={cx('previewPlaceholder')}>
                  {renderArtifactKindIcon(selected?.kind ?? 'file', 32)}
                  {!!selected && <Text>{t('browser.workspaceArtifactsNoPreview')}</Text>}
                </div>
              )}
            </div>
            <div className={cx('previewActions')}>
              {!!selected && (
                <>
                  <Button size="sm" variant="outline" onClick={() => void openPath(selected.path)}>
                    <ArrowSquareOutIcon size={14} />
                    {t('browser.workspaceArtifactsOpen')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void revealPath(selected.path)}>
                    <FolderSimpleIcon size={14} />
                    {t('browser.workspaceArtifactsReveal')}
                  </Button>
                </>
              )}
              <CopyButton
                value={selected?.relativePath ?? selectedPath}
                label={t('browser.workspaceArtifactsCopyPath')}
                copiedLabel={t('browser.workspaceArtifactsCopiedPath')}
                onCopy={() => copyText(selected?.relativePath ?? selectedPath)}
              />
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}

interface ArtifactCardProps {
  sessionId: string
  artifact: BrowserWorkspaceArtifactListItem
  locale: string
  selected: boolean
  onSelect: () => void
  onOpen: () => void
}

/** 截图墙上的一张：滚进视野才读图；单击选中，双击打开。 */
function ArtifactCard({
  sessionId,
  artifact,
  locale,
  selected,
  onSelect,
  onOpen,
}: ArtifactCardProps): ReactElement {
  const cardRef = useRef<HTMLButtonElement>(null)
  const visible = useSeenOnce(cardRef)
  const image = useSessionLocalImage({
    sessionId,
    path: artifact.path,
    bytes: artifact.size,
    enabled: visible,
  })

  return (
    <button
      ref={cardRef}
      type="button"
      className={cx('card')}
      data-selected={selected}
      title={artifact.relativePath}
      onClick={onSelect}
      onDoubleClick={onOpen}
    >
      <span className={cx('thumb')}>
        {image.url ? (
          <img src={image.url} alt="" draggable={false} />
        ) : (
          <span className={cx('thumbPlaceholder')}>
            {renderArtifactKindIcon(artifact.kind, 20)}
          </span>
        )}
      </span>
      <span className={cx('cardText')}>
        <Text className={cx('cardTime')}>
          {formatBrowserArtifactTime(artifact.modifiedAt, locale) || artifact.name}
        </Text>
        <Text className={cx('cardSize')}>{formatBrowserArtifactSize(artifact.size)}</Text>
      </span>
    </button>
  )
}

interface ArtifactImagePreviewProps {
  sessionId: string
  artifact: BrowserWorkspaceArtifactListItem
  onOpen: () => void
}

function ArtifactImagePreview({
  sessionId,
  artifact,
  onOpen,
}: ArtifactImagePreviewProps): ReactElement {
  const { t } = useI18n()
  const image = useSessionLocalImage({ sessionId, path: artifact.path, bytes: artifact.size })

  if (!image.url)
    return (
      <div className={cx('previewPlaceholder')}>{renderArtifactKindIcon(artifact.kind, 32)}</div>
    )
  return (
    <button
      type="button"
      className={cx('previewImageButton')}
      title={t('browser.workspaceArtifactsOpen')}
      onClick={onOpen}
    >
      <img className={cx('previewImage')} src={image.url} alt={artifact.name} draggable={false} />
    </button>
  )
}

/**
 * 元素第一次滚进视野（留一点提前量）之后一直为 true。观察器取元素自己所在窗口的：
 * 面板在独立窗口里，用主窗口的观察器量不到那边的视野。
 */
function useSeenOnce(ref: RefObject<Nullable<Element>>): boolean {
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (seen || !element) return undefined
    const view = element.ownerDocument.defaultView as Nullable<Window & typeof globalThis>
    if (!view?.IntersectionObserver) {
      setSeen(true)
      return undefined
    }
    const observer = new view.IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setSeen(true)
        observer.disconnect()
      },
      { rootMargin: ThumbnailPreloadMargin }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, seen])

  return seen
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
