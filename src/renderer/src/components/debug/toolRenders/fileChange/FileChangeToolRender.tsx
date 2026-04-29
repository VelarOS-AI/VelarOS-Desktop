import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowCounterClockwiseIcon,
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CodeIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import {
  Prism as SyntaxHighlighter,
  type SyntaxHighlighterProps,
} from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { AppError } from '@shared/error'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'
import { FileChangeToolNames } from '@shared/constants/toolRendering'
import { Result } from '@shared/result'
import { IconButton, Inline, Stack, ToolDisclosureCard } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { buildFileDiffSummary } from '@/utils/fileChangeDiff.utils'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/FileChangeToolRender.module.css'

const cx = StyleUtils.bindCx(styles)

const DIFF_CODE_THEME: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: 'inherit',
    textShadow: 'none',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: 'inherit',
    textShadow: 'none',
    fontFamily: 'inherit',
  },
}

const DIFF_CODE_PRE_STYLE: React.CSSProperties = {
  display: 'block',
  margin: 0,
  padding: 0,
  background: 'transparent',
  color: 'inherit',
  overflow: 'visible',
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  astro: 'astro',
  bash: 'bash',
  c: 'c',
  cc: 'cpp',
  cjs: 'javascript',
  clj: 'clojure',
  cpp: 'cpp',
  cs: 'csharp',
  css: 'css',
  dart: 'dart',
  diff: 'diff',
  dockerfile: 'docker',
  env: 'dotenv',
  go: 'go',
  graphql: 'graphql',
  h: 'c',
  hpp: 'cpp',
  html: 'html',
  java: 'java',
  js: 'javascript',
  json: 'json',
  jsonc: 'json',
  jsx: 'jsx',
  kt: 'kotlin',
  less: 'less',
  lua: 'lua',
  mjs: 'javascript',
  md: 'markdown',
  mdx: 'markdown',
  php: 'php',
  plist: 'xml',
  prisma: 'prisma',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sass: 'sass',
  scss: 'scss',
  sh: 'bash',
  sql: 'sql',
  svelte: 'svelte',
  swift: 'swift',
  toml: 'toml',
  ts: 'typescript',
  tsx: 'tsx',
  vue: 'vue',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zsh: 'bash',
}

const LANGUAGE_BY_FILENAME: Record<string, string> = {
  '.env': 'dotenv',
  dockerfile: 'docker',
  makefile: 'makefile',
}

function readChangeDescriptor(result: unknown): WorkspaceFileChangeDescriptor | null {
  const source =
    result && typeof result === 'object' && Reflect.has(result, 'change')
      ? Reflect.get(result, 'change')
      : result

  if (!source || typeof source !== 'object') {
    return null
  }

  const changeId = Reflect.get(source, 'changeId')
  const path = Reflect.get(source, 'path')
  const created = Reflect.get(source, 'created')

  if (typeof changeId !== 'string' || typeof path !== 'string' || typeof created !== 'boolean') {
    return null
  }

  return {
    changeId,
    path,
    created,
  }
}

function readString(result: unknown, key: string): string | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'string' && !value.trim().isBlank ? value : null
}

function readNumber(result: unknown, key: string): number | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'number' ? value : null
}

function readBoolean(result: unknown, key: string): boolean | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'boolean' ? value : null
}

function getCodeLanguage(filePath: string): string {
  const normalizedPath = filePath.split(/[?#]/)[0]?.toLowerCase() ?? ''
  const fileName = normalizedPath.split(/[\\/]/).pop() ?? ''

  if (fileName in LANGUAGE_BY_FILENAME) {
    return LANGUAGE_BY_FILENAME[fileName]
  }

  if (fileName.endsWith('.d.ts')) {
    return 'typescript'
  }

  const extension = fileName.match(/\.([a-z0-9]+)$/)?.[1]
  return extension ? (LANGUAGE_BY_EXTENSION[extension] ?? 'text') : 'text'
}

const DiffCodeText = memo(
  ({ text, language }: { text: string; language: string }): React.ReactElement => (
    <span className={styles.diffText}>
      <SyntaxHighlighter
        language={language}
        style={DIFF_CODE_THEME}
        PreTag="span"
        CodeTag="span"
        customStyle={DIFF_CODE_PRE_STYLE}
        codeTagProps={{ className: styles.diffCode }}
      >
        {text || ' '}
      </SyntaxHighlighter>
    </span>
  )
)

DiffCodeText.displayName = 'DiffCodeText'

const FileChangeToolRender = memo(
  ({
    block,
    compact = false,
    sessionId,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
  }): React.ReactElement => {
    const { t } = useI18n()
    const message = useGlobalMessage()
    const previewRequestedRef = useRef(false)
    const change = readChangeDescriptor(block.result)
    const canPreview = !!sessionId && !!change?.changeId
    const [open, setOpen] = useState(() => !compact && !block.error && canPreview)
    const [preview, setPreview] = useState<SystemFileChangePreviewResult | null>(null)
    const [rolledBackState, setRolledBackState] = useState<boolean | null>(null)
    const [previewLoadFailed, setPreviewLoadFailed] = useState(false)
    const [isLoading, setIsLoading] = useState(false)
    const [isTogglingChange, setIsTogglingChange] = useState(false)
    const resolvedPath =
      change?.path ??
      readString(block.result, 'path') ??
      readString(block.args, 'path')
    const path = resolvedPath ?? t('chat.fileChangeUnknownFile')
    const errorMessage = block.error
      ? getErrorMessage(block.error, t('chat.fileChangeErrorFallback'))
      : null
    const codeLanguage = useMemo(() => getCodeLanguage(path), [path])
    const replacements = readNumber(block.result, 'replacements')
    const operations = readNumber(block.result, 'operations')
    const resultChanged = readBoolean(block.result, 'changed')
    const diffSummary = useMemo(() => {
      if (!preview) {
        return null
      }

      return buildFileDiffSummary(preview.beforeContent, preview.afterContent)
    }, [preview])
    const isRolledBack = rolledBackState ?? preview?.rolledBack ?? false
    const diffShowsNoChanges = !!diffSummary && diffSummary.added === 0 && diffSummary.removed === 0
    const isUnchanged = !block.error && (resultChanged === false || diffShowsNoChanges)
    const summaryContent = isUnchanged ? (
      <span className={cx('summaryBadge', 'summaryBadgeNeutral')}>
        {t('chat.fileChangeNoActualChanges')}
      </span>
    ) : diffSummary ? (
      <>
        <span className={cx('summaryBadge', 'summaryBadgeAdded')}>
          {t('chat.fileChangeAddedCount', { count: diffSummary.added })}
        </span>
        <span className={cx('summaryBadge', 'summaryBadgeRemoved')}>
          {t('chat.fileChangeRemovedCount', { count: diffSummary.removed })}
        </span>
      </>
    ) : null
    const summaryText = isUnchanged
      ? t('chat.fileChangeNoActualChanges')
      : diffSummary
      ? t('chat.fileChangeSummary', {
          added: diffSummary.added,
          removed: diffSummary.removed,
        })
      : replacements
        ? t('chat.fileChangeReplacementCount', { count: replacements })
        : operations
          ? t('chat.fileChangeOperationCount', { count: operations })
          : null
    const detailMessage = errorMessage
      ? errorMessage
      : previewLoadFailed
        ? t('chat.fileChangePreviewUnavailable')
        : !isLoading && !diffSummary && !summaryText && !canPreview
          ? t('chat.fileChangePreviewUnavailable')
          : null
    const noExpandableContentMessage =
      !isLoading && !diffSummary
        ? block.error || previewLoadFailed || !canPreview
          ? (detailMessage ?? t('chat.fileChangePreviewUnavailable'))
          : null
        : null
    const tone = block.error ? 'error' : isUnchanged ? 'neutral' : isRolledBack ? 'warning' : 'success'
    const showHeaderActions = !block.error
    const headerMeta =
      summaryContent || showHeaderActions ? (
        <>
          {!!summaryContent && (
            <Inline className={styles.summaryBadges} gap="xs">
              {summaryContent}
            </Inline>
          )}
          {showHeaderActions && (
            <Inline className={styles.headerActions} gap="xs">
              <IconButton
                label={t('chat.fileChangeOpen')}
                size="icon-sm"
                className={styles.actionIconButton}
                disabled={!sessionId}
                onClick={(event) =>
                  handleHeaderActionClick(event, () => {
                    void handleOpenFile()
                  })
                }
              >
                <ArrowSquareOutIcon size={14} />
              </IconButton>
              <IconButton
                label={isRolledBack ? t('chat.fileChangeRestore') : t('chat.fileChangeUndo')}
                size="icon-sm"
                className={styles.actionIconButton}
                disabled={
                  !sessionId ||
                  !change?.changeId ||
                  isUnchanged ||
                  isLoading ||
                  isTogglingChange ||
                  previewLoadFailed
                }
                onClick={(event) =>
                  handleHeaderActionClick(event, () => {
                    void handleToggleChange()
                  })
                }
              >
                {isTogglingChange ? (
                  <SpinnerGapIcon size={14} className={styles.spinIcon} />
                ) : isRolledBack ? (
                  <ArrowClockwiseIcon size={14} />
                ) : (
                  <ArrowCounterClockwiseIcon size={14} />
                )}
              </IconButton>
            </Inline>
          )}
        </>
      ) : undefined

    useEffect(() => {
      previewRequestedRef.current = false
      setPreview(null)
      setRolledBackState(null)
      setPreviewLoadFailed(false)
    }, [change?.changeId, sessionId])

    useEffect(() => {
      if (!open) {
        return
      }

      void requestPreview()
    }, [open])

    useEffect(() => {
      if (block.error || previewLoadFailed || !canPreview) {
        setOpen(false)
      }
    }, [block.error, previewLoadFailed, canPreview])

    async function loadPreview(): Promise<void> {
      if (!sessionId || !change?.changeId) {
        return
      }

      setIsLoading(true)
      setPreviewLoadFailed(false)

      try {
        const result = await window.api.getFileChangePreview(sessionId, change.changeId)
        const nextPreview = Result.unwrap(result)
        setPreview(nextPreview)
        setRolledBackState(nextPreview.rolledBack)
      } catch (error) {
        setPreviewLoadFailed(true)
        setOpen(false)
        showNotice(t('chat.fileChangePreviewErrorTitle'), error)
      } finally {
        setIsLoading(false)
      }
    }

    async function requestPreview(): Promise<void> {
      if (
        previewRequestedRef.current ||
        preview ||
        isLoading ||
        previewLoadFailed ||
        !sessionId ||
        !change?.changeId
      ) {
        return
      }

      previewRequestedRef.current = true
      await loadPreview()
    }

    async function handleOpenFile(): Promise<void> {
      if (!sessionId) {
        return
      }

      try {
        Result.unwrap(await window.api.openPath(sessionId, path))
      } catch (error) {
        showNotice(t('chat.fileChangeOpenErrorTitle'), error)
      }
    }

    async function handleToggleChange(): Promise<void> {
      if (!sessionId || !change?.changeId) {
        return
      }

      setIsTogglingChange(true)

      try {
        const result = isRolledBack
          ? Result.unwrap(await window.api.restoreFileChange(sessionId, change.changeId))
          : Result.unwrap(await window.api.rollbackFileChange(sessionId, change.changeId))
        setRolledBackState(result.rolledBack)
        setPreview((current) => (current ? { ...current, rolledBack: result.rolledBack } : current))
      } catch (error) {
        showNotice(
          isRolledBack ? t('chat.fileChangeRestoreErrorTitle') : t('chat.fileChangeUndoErrorTitle'),
          error
        )
      } finally {
        setIsTogglingChange(false)
      }
    }

    function showNotice(title: string, error: unknown): void {
      const appError = AppError.from(error)
      const description = getErrorMessage(appError, t('chat.fileChangeErrorFallback'))
      const tone =
        appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error'

      message.open({
        title,
        description,
        tone,
      })
    }

    function handleHeaderActionClick(
      event: React.MouseEvent<HTMLButtonElement>,
      action: () => void
    ): void {
      event.preventDefault()
      event.stopPropagation()
      action()
    }

    function handleDisclosureOpenChange(nextOpen: boolean): void {
      if (nextOpen && noExpandableContentMessage) {
        showDisclosureNotice(noExpandableContentMessage)
        setOpen(false)
        return
      }

      setOpen(nextOpen)

      if (nextOpen) {
        void requestPreview()
      }
    }

    function showDisclosureNotice(description: string): void {
      message.open({
        title: block.error ? t('chat.fileChangeFailed') : t('chat.fileChangePreviewUnavailable'),
        description: block.error ? description : path,
        tone: block.error ? 'error' : 'warning',
      })
    }

    return (
      <>
        <ToolDisclosureCard
          statusTone={tone}
          defaultOpen={!compact}
          open={open}
          onOpenChange={handleDisclosureOpenChange}
          showCaret={!noExpandableContentMessage}
          statusIcon={
            block.error ? (
              <WarningCircleIcon size={14} weight="fill" />
            ) : isUnchanged ? (
              <CheckCircleIcon size={14} weight="fill" />
            ) : isRolledBack ? (
              <ArrowClockwiseIcon size={14} weight="bold" />
            ) : (
              <CheckCircleIcon size={14} weight="fill" />
            )
          }
          leadingIcon={<CodeIcon size={12} className={styles.fileIcon} />}
          title={t('chat.fileChange')}
          meta={headerMeta}
          subtitle={
            <Stack gap="xs">
              {!!errorMessage && (
                <p className={styles.errorText} title={errorMessage}>
                  {errorMessage}
                </p>
              )}
              {(!errorMessage || !!resolvedPath) && (
                <p className={styles.filePath} title={path}>
                  {path}
                </p>
              )}
            </Stack>
          }
        >
          <Stack className={styles.body} gap="sm">
            {isLoading && (
              <div className={styles.feedbackCard}>
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
                <span>{t('chat.fileChangeLoading')}</span>
              </div>
            )}

            {diffSummary && !isLoading && !block.error && (
              <div className={cx('diffTable', isUnchanged && 'diffTableUnchanged')}>
                {diffSummary.rows.map((row, index) =>
                  row.kind === 'collapsed' ? (
                    <div key={`collapsed:${index}`} className={styles.collapsedRow}>
                      {t('chat.fileChangeCollapsed', {
                        count: row.hiddenCount ?? 0,
                      })}
                    </div>
                  ) : (
                    <div
                      key={`${row.kind}:${index}`}
                      className={cx(
                        'diffRow',
                        isUnchanged && 'diffRowUnchanged',
                        row.kind === 'add' && 'diffRowAdd',
                        row.kind === 'remove' && 'diffRowRemove'
                      )}
                    >
                      <span className={styles.lineNumber}>
                        {row.newLineNumber ?? row.oldLineNumber ?? ''}
                      </span>
                      <span className={styles.diffMarker}>
                        {row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' '}
                      </span>
                      <DiffCodeText text={row.text} language={codeLanguage} />
                    </div>
                  )
                )}
              </div>
            )}
          </Stack>
        </ToolDisclosureCard>
      </>
    )
  }
)

FileChangeToolRender.displayName = 'FileChangeToolRender'

FileChangeToolNames.forEach((toolName) => {
  ToolRenderRegistry.register(toolName, FileChangeToolRender)
})

function getErrorMessage(error: unknown, fallback = ''): string {
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string' && message.trim().length > 0) {
      return message
    }
  }

  return fallback
}

export { FileChangeToolRender }
