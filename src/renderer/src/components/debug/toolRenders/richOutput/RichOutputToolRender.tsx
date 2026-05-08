import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowSquareOutIcon,
  BrainIcon,
  CaretDownIcon,
  CaretRightIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderOpenIcon,
  GitCommitIcon,
  GlobeIcon,
  MagnifyingGlassIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { Result } from '@shared/result'
import type { ToolCallBlock } from '@shared/types'
import { Badge, CompactToolRow, IconButton } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useIntersectionObserver } from '@/hooks/ui/useIntersectionObserver'
import { useI18n, type MessageKey } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style/style.utils'
import { getToolStatusLabel } from '@/utils/tool/toolCallSummary.utils'
import styles from '@/styles/components/debug/toolRenders/richOutput/RichOutputToolRender.module.css'

const cx = StyleUtils.bindCx(styles)

type RichTone = 'neutral' | 'running' | 'error'

interface RichCardProps {
  icon: React.ReactNode
  title: string
  subtitle?: string
  badge?: string
  toolBlock?: ToolCallBlock
  tone?: RichTone
  compact?: boolean
  actions?: React.ReactNode
  children?: React.ReactNode
}

interface SearchResultItem {
  title: string
  url: string
  content: string
  score?: number
  sourceId?: string
}

interface MemoryItem {
  id: string
  kind: string
  title: string
  summary?: string
  content?: string
  source?: string
  tags?: string[]
  createdAt?: number
  updatedAt?: number
  score?: number
  snippet?: string
}

interface GitCommitItem {
  hash: string
  shortHash: string
  authorName: string
  authorEmail?: string
  date: string
  subject: string
  refs?: string
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && !value.trim().isBlank ? value.trim() : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function compactText(text: string, maxLength: number): string {
  const normalized = text.replaceAll(/\s+/g, ' ').trim()
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized
}

function formatCount(count: number | null, fallback: number): string {
  return String(count ?? fallback)
}

function formatBytes(value: number | null): string | null {
  if (value === null) {
    return null
  }

  if (value < 1024) {
    return `${value} B`
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`
  }

  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function formatDate(value: unknown, locale: string): string | null {
  const date =
    typeof value === 'number' ? new Date(value) : typeof value === 'string' ? new Date(value) : null

  if (!date || Number.isNaN(date.getTime())) {
    return null
  }

  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function getUrlHost(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

function RichCard({
  icon,
  title,
  subtitle,
  badge,
  toolBlock,
  tone = 'neutral',
  compact = false,
  actions,
  children,
}: RichCardProps): React.ReactElement {
  const { locale, t } = useI18n()
  const statusLabel = toolBlock ? getToolStatusLabel(toolBlock, locale) : null
  const { ref: rootRef, isIntersecting } = useIntersectionObserver<HTMLDivElement>({
    rootMargin: '720px 0px',
  })
  const [isExpanded, setIsExpanded] = useState(false)
  const [bodyHeight, setBodyHeight] = useState(0)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const shouldShowBody = isExpanded && !!children
  const shouldRenderBody = shouldShowBody && isIntersecting

  useEffect(() => {
    if (!shouldRenderBody) {
      return undefined
    }

    const body = bodyRef.current
    if (!body) {
      return undefined
    }

    const updateBodyHeight = (): void => {
      setBodyHeight(body.offsetHeight)
    }

    updateBodyHeight()

    if (typeof window === 'undefined' || !window.ResizeObserver) {
      return undefined
    }

    const observer = new ResizeObserver(updateBodyHeight)
    observer.observe(body)

    return () => observer.disconnect()
  }, [children, shouldRenderBody])

  if (compact) {
    return (
      <CompactToolRow
        tone={tone}
        icon={icon}
        label={title}
        detail={subtitle}
        detailTitle={subtitle}
        count={statusLabel ?? badge}
      />
    )
  }

  return (
    <div ref={rootRef} className={cx('root', tone, !isExpanded && 'collapsed')}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.headerButton}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? t('chat.richCollapse') : t('chat.richExpand')}
          onClick={() => setIsExpanded((value) => !value)}
        >
          <span className={styles.leadingIcon}>{icon}</span>
          <span className={styles.titleGroup}>
            <span className={styles.titleRow}>
              <span className={styles.titleText}>{title}</span>
              {badge && (
                <Badge variant="secondary" className={styles.badge}>
                  {badge}
                </Badge>
              )}
            </span>
            {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
          </span>
          <span className={styles.caret} aria-hidden="true">
            {isExpanded ? <CaretDownIcon size={14} /> : <CaretRightIcon size={14} />}
          </span>
        </button>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      {shouldRenderBody ? (
        <div ref={bodyRef} className={styles.body}>
          {children}
        </div>
      ) : shouldShowBody && bodyHeight > 0 ? (
        <div className={styles.bodyPlaceholder} style={{ height: bodyHeight }} />
      ) : null}
    </div>
  )
}

function RunningBody({ label }: { label: string }): React.ReactElement {
  return (
    <div className={styles.emptyState}>
      <SpinnerGapIcon size={14} className={styles.spinIcon} />
      <span>{label}</span>
    </div>
  )
}

function ErrorCard({
  block,
  compact,
  title,
}: {
  block: ToolCallBlock
  compact?: boolean
  title: string
}): React.ReactElement | null {
  if (!block.error) {
    return null
  }

  return (
    <RichCard
      icon={<WarningCircleIcon size={14} weight="fill" />}
      title={title}
      subtitle={block.error}
      toolBlock={block}
      tone="error"
      compact={compact}
    />
  )
}

const SearchResultToolRender = memo(function SearchResultToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): React.ReactElement {
  const { t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const query = readString(args?.query) ?? t('chat.richSearchTitle')
  const answer = readString(result?.answer)
  const message = readString(result?.message)
  const count = readNumber(result?.count)
  const results = useMemo<SearchResultItem[]>(
    () =>
      readArray(result?.results)
        .map(readRecord)
        .filter((item): item is Record<string, unknown> => !!item)
        .map((item) => ({
          title: readString(item.title) ?? readString(item.url) ?? t('chat.richUntitled'),
          url: readString(item.url) ?? '',
          content: readString(item.content) ?? '',
          score: readNumber(item.score) ?? undefined,
          sourceId: readString(item.source_id) ?? undefined,
        }))
        .filter((item) => item.url || item.content),
    [result?.results, t]
  )

  const error = <ErrorCard block={block} compact={compact} title={t('chat.richSearchTitle')} />
  if (error) return error

  return (
    <RichCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GlobeIcon size={14} />
        )
      }
      title={t('chat.richSearchTitle')}
      subtitle={query}
      badge={formatCount(count, results.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RunningBody label={t('chat.richSearchRunning')} />
      ) : (
        <>
          {answer && <p className={styles.answer}>{answer}</p>}
          {message && <p className={styles.emptyState}>{message}</p>}
          {results.length ? (
            <div className={styles.resultList}>
              {results.map((item, index) => (
                <button
                  key={`${item.url || item.title}-${index}`}
                  type="button"
                  className={styles.searchItem}
                  onClick={() => {
                    if (item.url) {
                      window.open(item.url, '_blank', 'noopener,noreferrer')
                    }
                  }}
                >
                  <span className={styles.searchMeta}>
                    <MagnifyingGlassIcon size={12} />
                    <span>{getUrlHost(item.url) ?? t('chat.richSearchSource')}</span>
                    {item.sourceId && <code className={styles.inlineCode}>{item.sourceId}</code>}
                  </span>
                  <span className={styles.itemTitle}>{item.title}</span>
                  {item.content && <span className={styles.itemDescription}>{item.content}</span>}
                </button>
              ))}
            </div>
          ) : !answer && !message ? (
            <p className={styles.emptyState}>{t('chat.richNoResults')}</p>
          ) : null}
        </>
      )}
    </RichCard>
  )
})

const WebReadToolRender = memo(function WebReadToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): React.ReactElement {
  const { t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const sourceId = readString(result?.source_id) ?? readString(args?.source_id)
  const title = readString(result?.title) ?? sourceId ?? t('chat.richWebReadTitle')
  const url = readString(result?.url)
  const content = readString(result?.content)
  const message = readString(result?.message)
  const hasToolError = result?.error === true
  const chunkIndex = readNumber(result?.chunk_index)
  const totalChunks = readNumber(result?.total_chunks)
  const badge = chunkIndex && totalChunks ? `${chunkIndex}/${totalChunks}` : (sourceId ?? undefined)

  const error = <ErrorCard block={block} compact={compact} title={t('chat.richWebReadTitle')} />
  if (error) return error

  return (
    <RichCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : hasToolError ? (
          <WarningCircleIcon size={14} weight="fill" />
        ) : (
          <FileTextIcon size={14} />
        )
      }
      title={t('chat.richWebReadTitle')}
      subtitle={title}
      badge={badge}
      toolBlock={block}
      tone={block.isRunning ? 'running' : hasToolError ? 'error' : 'neutral'}
      compact={compact}
      actions={
        url ? (
          <IconButton
            label={t('chat.richOpenSource')}
            size="icon-sm"
            variant="ghost"
            className={styles.actionButton}
            onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
          >
            <ArrowSquareOutIcon size={14} />
          </IconButton>
        ) : undefined
      }
    >
      {block.isRunning ? (
        <RunningBody label={t('chat.richWebReadRunning')} />
      ) : hasToolError ? (
        <p className={styles.emptyState}>{message ?? t('chat.richWebReadFailed')}</p>
      ) : (
        <div className={styles.artifactPanel}>
          {url && <span className={styles.searchMeta}>{getUrlHost(url) ?? url}</span>}
          {content ? (
            <p className={styles.answer}>{content}</p>
          ) : (
            <p className={styles.emptyState}>{t('chat.richNoResults')}</p>
          )}
        </div>
      )}
    </RichCard>
  )
})

const ArtifactToolRender = memo(function ArtifactToolRender({
  block,
  compact,
  sessionId,
  formatPathForDisplay,
}: {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}): React.ReactElement {
  const { t } = useI18n()
  const notice = useGlobalMessage()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const path = readString(result?.path)
  const displayPath = path && formatPathForDisplay ? formatPathForDisplay(path) : path
  const filename =
    readString(result?.filename) ??
    readString(args?.filename) ??
    (path ? path.split(/[\\/]/).pop() : null) ??
    t('chat.richArtifactTitle')
  const artifactType = readString(result?.type) ?? readString(args?.type)
  const bytes = formatBytes(readNumber(result?.bytes))
  const title = readString(result?.title) ?? readString(args?.title) ?? filename
  const subtitle = [filename, bytes].filter(Boolean).join(' · ')

  const error = <ErrorCard block={block} compact={compact} title={t('chat.richArtifactTitle')} />
  if (error) return error

  async function openPath(kind: 'open' | 'reveal'): Promise<void> {
    if (!sessionId || !path) {
      return
    }

    try {
      if (kind === 'open') {
        Result.unwrap(await window.api.openPath(sessionId, path))
      } else {
        Result.unwrap(await window.api.revealPath(sessionId, path))
      }
    } catch (error) {
      notice.error({
        title: t('chat.richOpenFailed'),
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return (
    <RichCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <FileTextIcon size={14} />
        )
      }
      title={t('chat.richArtifactTitle')}
      subtitle={subtitle || title}
      badge={artifactType ?? undefined}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
      actions={
        path ? (
          <>
            <IconButton
              label={t('chat.richRevealArtifact')}
              size="icon-sm"
              variant="ghost"
              className={styles.actionButton}
              disabled={!sessionId}
              onClick={() => {
                void openPath('reveal')
              }}
            >
              <FolderOpenIcon size={14} />
            </IconButton>
            <IconButton
              label={t('chat.richOpenArtifact')}
              size="icon-sm"
              variant="ghost"
              className={styles.actionButton}
              disabled={!sessionId}
              onClick={() => {
                void openPath('open')
              }}
            >
              <ArrowSquareOutIcon size={14} />
            </IconButton>
          </>
        ) : undefined
      }
    >
      {block.isRunning ? (
        <RunningBody label={t('chat.richArtifactRunning')} />
      ) : (
        <div className={styles.artifactPanel}>
          <span className={styles.itemTitle}>{title}</span>
          {displayPath && <code className={styles.pathText}>{displayPath}</code>}
        </div>
      )}
    </RichCard>
  )
})

function readMemoryItems(result: Record<string, unknown> | null): MemoryItem[] {
  return readArray(result?.memories ?? result?.results)
    .map(readRecord)
    .filter((item): item is Record<string, unknown> => !!item)
    .map((item) => ({
      id: readString(item.id) ?? '',
      kind: readString(item.kind) ?? 'memory',
      title: readString(item.title) ?? 'Memory',
      summary: readString(item.summary) ?? undefined,
      content: readString(item.content) ?? undefined,
      source: readString(item.source) ?? undefined,
      tags: readArray(item.tags).filter((tag): tag is string => typeof tag === 'string'),
      createdAt: readNumber(item.createdAt) ?? undefined,
      updatedAt: readNumber(item.updatedAt) ?? undefined,
      score: readNumber(item.score) ?? undefined,
      snippet: readString(item.snippet) ?? undefined,
    }))
}

function getMemoryTitle(toolName: string, t: (key: MessageKey) => string): string {
  switch (toolName) {
    case 'browse_memory':
      return t('chat.richMemoryBrowseTitle')
    case 'lookup_entity':
      return t('chat.richMemoryEntityTitle')
    case 'get_user_profile':
      return t('chat.richUserProfileTitle')
    case 'recall_memory':
    default:
      return t('chat.richMemoryRecallTitle')
  }
}

const MemoryRecallToolRender = memo(function MemoryRecallToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): React.ReactElement {
  const { locale, t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const title = getMemoryTitle(block.toolName, t)
  const subtitle =
    readString(args?.query) ??
    readString(args?.name) ??
    readString(result?.entity) ??
    readString(args?.kind) ??
    undefined
  const count = readNumber(result?.count)
  const memories = useMemo(() => readMemoryItems(result), [result])
  const profile = readString(result?.profile)

  const error = <ErrorCard block={block} compact={compact} title={title} />
  if (error) return error

  return (
    <RichCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : block.toolName === 'browse_memory' ? (
          <DatabaseIcon size={14} />
        ) : (
          <BrainIcon size={14} />
        )
      }
      title={title}
      subtitle={subtitle}
      badge={formatCount(count, memories.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RunningBody label={t('chat.richMemoryRunning')} />
      ) : (
        <>
          {profile && <p className={styles.answer}>{profile}</p>}
          {memories.length ? (
            <div className={styles.memoryList}>
              {memories.map((memory) => (
                <article
                  key={memory.id || `${memory.kind}-${memory.title}`}
                  className={styles.memoryItem}
                >
                  <div className={styles.itemHeader}>
                    <span className={styles.itemTitle}>{memory.title}</span>
                    <Badge variant="outline" className={styles.badge}>
                      {memory.kind}
                    </Badge>
                  </div>
                  <p className={styles.itemDescription}>
                    {memory.snippet ?? memory.summary ?? compactText(memory.content ?? '', 220)}
                  </p>
                  <div className={styles.itemMeta}>
                    {memory.source && <span>{memory.source}</span>}
                    {formatDate(memory.updatedAt ?? memory.createdAt, locale) && (
                      <span>{formatDate(memory.updatedAt ?? memory.createdAt, locale)}</span>
                    )}
                    {memory.tags?.slice(0, 4).map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          ) : !profile ? (
            <p className={styles.emptyState}>{t('chat.richNoResults')}</p>
          ) : null}
        </>
      )}
    </RichCard>
  )
})

function readGitCommits(result: Record<string, unknown> | null): GitCommitItem[] {
  return readArray(result?.commits)
    .map(readRecord)
    .filter((item): item is Record<string, unknown> => !!item)
    .map((item) => ({
      hash: readString(item.hash) ?? '',
      shortHash: readString(item.shortHash) ?? readString(item.hash)?.slice(0, 7) ?? '',
      authorName: readString(item.authorName) ?? '',
      authorEmail: readString(item.authorEmail) ?? undefined,
      date: readString(item.date) ?? '',
      subject: readString(item.subject) ?? '',
      refs: readString(item.refs) ?? undefined,
    }))
}

const GitCommitsToolRender = memo(function GitCommitsToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): React.ReactElement {
  const { locale, t } = useI18n()
  const result = readRecord(block.result)
  const count = readNumber(result?.count)
  const commits = useMemo(() => readGitCommits(result), [result])

  const error = <ErrorCard block={block} compact={compact} title={t('chat.richGitTitle')} />
  if (error) return error

  return (
    <RichCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GitCommitIcon size={14} />
        )
      }
      title={t('chat.richGitTitle')}
      badge={formatCount(count, commits.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RunningBody label={t('chat.richGitRunning')} />
      ) : commits.length ? (
        <div className={styles.commitList}>
          {commits.map((commit) => (
            <article key={commit.hash || commit.shortHash} className={styles.commitItem}>
              <code className={styles.commitHash}>{commit.shortHash}</code>
              <div className={styles.commitBody}>
                <span className={styles.itemTitle}>{commit.subject || commit.hash}</span>
                <span className={styles.itemMeta}>
                  {[commit.authorName, formatDate(commit.date, locale), commit.refs]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className={styles.emptyState}>{t('chat.richNoResults')}</p>
      )}
    </RichCard>
  )
})

ToolRenderRegistry.register('web_search', SearchResultToolRender)
ToolRenderRegistry.register('web_read', WebReadToolRender)
ToolRenderRegistry.register('produce_artifact', ArtifactToolRender)
ToolRenderRegistry.register('recall_memory', MemoryRecallToolRender)
ToolRenderRegistry.register('browse_memory', MemoryRecallToolRender)
ToolRenderRegistry.register('lookup_entity', MemoryRecallToolRender)
ToolRenderRegistry.register('get_user_profile', MemoryRecallToolRender)
ToolRenderRegistry.register('get_git_commits', GitCommitsToolRender)

export {
  ArtifactToolRender,
  GitCommitsToolRender,
  MemoryRecallToolRender,
  SearchResultToolRender,
  WebReadToolRender,
}
