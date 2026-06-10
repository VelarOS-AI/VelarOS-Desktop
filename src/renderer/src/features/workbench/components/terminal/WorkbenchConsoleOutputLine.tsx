import { type ReactElement, useMemo } from 'react'

import {
  highlightWorkbenchConsoleOutput,
  type WorkbenchConsoleOutputTokenKind,
} from '@/features/workbench/models/commands/workbenchConsoleOutputHighlight'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const TOKEN_CLASS: Partial<Record<WorkbenchConsoleOutputTokenKind, string>> = {
  timestamp: styles.consoleTokenTimestamp,
  levelDbg: styles.consoleTokenLevelDbg,
  levelInfo: styles.consoleTokenLevelInfo,
  levelWarn: styles.consoleTokenLevelWarn,
  levelError: styles.consoleTokenLevelError,
  jsonKey: styles.consoleTokenJsonKey,
  string: styles.consoleTokenString,
  number: styles.consoleTokenNumber,
  boolean: styles.consoleTokenBoolean,
  stackFunction: styles.consoleTokenStackFunction,
  stackPath: styles.consoleTokenStackPath,
  ansiBlack: styles.consoleAnsiBlack,
  ansiRed: styles.consoleAnsiRed,
  ansiGreen: styles.consoleAnsiGreen,
  ansiYellow: styles.consoleAnsiYellow,
  ansiBlue: styles.consoleAnsiBlue,
  ansiMagenta: styles.consoleAnsiMagenta,
  ansiCyan: styles.consoleAnsiCyan,
  ansiWhite: styles.consoleAnsiWhite,
  ansiBrightBlack: styles.consoleAnsiBrightBlack,
  ansiBrightRed: styles.consoleAnsiBrightRed,
  ansiBrightGreen: styles.consoleAnsiBrightGreen,
  ansiBrightYellow: styles.consoleAnsiBrightYellow,
  ansiBrightBlue: styles.consoleAnsiBrightBlue,
  ansiBrightMagenta: styles.consoleAnsiBrightMagenta,
  ansiBrightCyan: styles.consoleAnsiBrightCyan,
  ansiBrightWhite: styles.consoleAnsiBrightWhite,
}

interface WorkbenchConsoleOutputLineProps {
  text: string
  className?: string
  stream?: string
}

export function WorkbenchConsoleOutputLine({
  text,
  className,
  stream,
}: WorkbenchConsoleOutputLineProps): ReactElement {
  const tokens = useMemo(() => highlightWorkbenchConsoleOutput(text), [text])

  return (
    <pre className={className} data-stream={stream}>
      {tokens.map((token, index) => {
        const tokenClass = TOKEN_CLASS[token.kind]
        if (!tokenClass) return token.text

        return (
          <span key={`${index}-${token.kind}`} className={tokenClass}>
            {token.text}
          </span>
        )
      })}
    </pre>
  )
}
