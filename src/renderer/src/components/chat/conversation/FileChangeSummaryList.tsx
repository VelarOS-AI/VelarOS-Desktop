import React, { memo } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ArrowSquareOutIcon,
  CaretRightIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { Prism as SyntaxHighlighter, type SyntaxHighlighterProps } from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { IconButton } from '@/components/ui'
import { useI18n } from '@/i18n'
import type { FileDiffSummary } from '@/utils/fileChangeDiff.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/MessageFileChangeSummary.module.css'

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

export interface FileChangeSummaryListEntry {
  key: string
  path: string
  added: number
  removed: number
  diffSummaries: FileDiffSummary[]
  changeIds?: string[]
  disabled?: boolean
  actionsDisabled?: boolean
  rolledBack?: boolean
  isToggling?: boolean
  addedLabel?: React.ReactNode
  removedLabel?: React.ReactNode
}

interface FileChangeSummaryListProps {
  entries: FileChangeSummaryListEntry[]
  expandedKeys: ReadonlySet<string>
  onToggleEntry: (key: string) => void
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void
  onToggleEntryChanges?: (entry: FileChangeSummaryListEntry) => void
  formatPathForDisplay?: (path: string) => string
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

DiffCodeText.displayName = 'FileChangeSummaryDiffCodeText'

function DiffRows({
  summary,
  changeIndex,
  language,
}: {
  summary: FileDiffSummary
  changeIndex: number
  language: string
}): React.ReactElement {
  const { t } = useI18n()

  return (
    <div className={styles.diffTable} aria-label={`change-${changeIndex + 1}`}>
      {summary.rows.map((row, index) =>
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
            <DiffCodeText text={row.text} language={language} />
          </div>
        )
      )}
    </div>
  )
}

function FileChangeSummaryRow({
  entry,
  expanded,
  onToggle,
  onOpen,
  onToggleChanges,
  formatPathForDisplay,
}: {
  entry: FileChangeSummaryListEntry
  expanded: boolean
  onToggle: () => void
  onOpen?: () => void
  onToggleChanges?: () => void
  formatPathForDisplay?: (path: string) => string
}): React.ReactElement {
  const { t } = useI18n()
  const displayPath = formatPathForDisplay ? formatPathForDisplay(entry.path) : entry.path
  const disabled = entry.disabled === true
  const language = getCodeLanguage(entry.path)
  const canToggleChanges = !!onToggleChanges && (entry.changeIds?.length ?? 0) > 0
  const toggleChangeLabel = entry.rolledBack
    ? t('chat.fileChangeRestore')
    : t('chat.fileChangeUndo')

  return (
    <div className={styles.fileBlock}>
      <div className={styles.fileButton}>
        <button
          type="button"
          className={styles.fileToggleButton}
          aria-expanded={expanded}
          disabled={disabled}
          onClick={onToggle}
        >
          <span className={styles.filePath} title={displayPath}>
            {displayPath}
          </span>
          <span className={styles.fileStats} aria-label={`+${entry.added} -${entry.removed}`}>
            <span className={styles.added}>{entry.addedLabel ?? `+${entry.added}`}</span>
            <span className={styles.removed}>{entry.removedLabel ?? `-${entry.removed}`}</span>
          </span>
        </button>
        <span className={styles.fileActions}>
          {onToggleChanges ? (
            <IconButton
              label={toggleChangeLabel}
              size="icon-sm"
              className={styles.fileActionButton}
              disabled={
                !canToggleChanges ||
                entry.isToggling === true ||
                entry.actionsDisabled === true
              }
              onClick={onToggleChanges}
            >
              {entry.isToggling ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : entry.rolledBack ? (
                <ArrowClockwiseIcon size={14} />
              ) : (
                <ArrowCounterClockwiseIcon size={14} />
              )}
            </IconButton>
          ) : null}
          {onOpen ? (
            <IconButton
              label={t('chat.fileChangeOpen')}
              size="icon-sm"
              className={styles.fileActionButton}
              onClick={onOpen}
            >
              <ArrowSquareOutIcon size={14} />
            </IconButton>
          ) : null}
        </span>
        <button
          type="button"
          className={styles.fileExpandButton}
          aria-label={expanded ? t('chat.richCollapse') : t('chat.richExpand')}
          aria-expanded={expanded}
          disabled={disabled}
          onClick={onToggle}
        >
          <CaretRightIcon
            size={16}
            weight="bold"
            className={cx('chevron', expanded && 'chevronExpanded')}
            aria-hidden="true"
          />
        </button>
      </div>
      {expanded && (
        <div className={styles.fileBody}>
          {entry.diffSummaries.map((summary, index) => (
            <DiffRows
              key={`${entry.changeIds?.[index] ?? index}`}
              summary={summary}
              changeIndex={index}
              language={language}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export const FileChangeSummaryList = memo(
  ({
    entries,
    expandedKeys,
    onToggleEntry,
    onOpenEntry,
    onToggleEntryChanges,
    formatPathForDisplay,
  }: FileChangeSummaryListProps): React.ReactElement => (
    <div className={styles.fileList}>
      {entries.map((entry) => (
        <FileChangeSummaryRow
          key={entry.key}
          entry={entry}
          expanded={expandedKeys.has(entry.key)}
          formatPathForDisplay={formatPathForDisplay}
          onToggle={() => onToggleEntry(entry.key)}
          onOpen={onOpenEntry ? () => onOpenEntry(entry) : undefined}
          onToggleChanges={
            onToggleEntryChanges ? () => onToggleEntryChanges(entry) : undefined
          }
        />
      ))}
    </div>
  )
)

FileChangeSummaryList.displayName = 'FileChangeSummaryList'
