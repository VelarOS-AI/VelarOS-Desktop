import { isTrue } from '../typeGuards'

import { isEmpty } from './array.js'

const CommandSegmentSeparators = ['&&', '||', ';', '|', '\n'] as const

type CommandEvidenceMatchOptions = {
  allowInsertedTokens?: boolean
}

function commandEvidenceMatches(
  cited: string,
  ran: string,
  options: CommandEvidenceMatchOptions = {}
): boolean {
  const citedSegments = splitCommandEvidenceSegments(cited)
  if (isEmpty(citedSegments)) return false

  const ranSegments = splitCommandEvidenceSegments(ran)
  return citedSegments.every((segment) =>
    ranSegments.some((ranSegment) => commandEvidenceSegmentMatches(segment, ranSegment, options))
  )
}

function commandEvidenceSegmentMatches(
  cited: string,
  ran: string,
  options: CommandEvidenceMatchOptions = {}
): boolean {
  const citedTokens = tokenizeCommandEvidenceSegment(cited)
  const ranTokens = tokenizeCommandEvidenceSegment(ran)
  if (isEmpty(citedTokens) || isEmpty(ranTokens)) return false
  if (citedTokens.join(' ') === ranTokens.join(' ')) return true
  if (citedTokens.length < 2 || citedTokens[0] !== ranTokens[0]) return false
  if (commandTokensMatchWithOnlyTrailingShellNoise(citedTokens, ranTokens)) return true
  if (!isTrue(options.allowInsertedTokens)) return false

  return commandTokensMatchWithInsertedShellNoise(citedTokens, ranTokens)
}

function commandTokensMatchWithOnlyTrailingShellNoise(
  citedTokens: readonly string[],
  ranTokens: readonly string[]
): boolean {
  if (citedTokens.length > ranTokens.length) return false
  if (!citedTokens.every((token, index) => token === ranTokens[index])) return false

  return shellNoiseTokensCanBeIgnored(ranTokens.slice(citedTokens.length))
}

function commandTokensMatchWithInsertedShellNoise(
  citedTokens: readonly string[],
  ranTokens: readonly string[]
): boolean {
  let citedIndex = 0
  for (const token of ranTokens) {
    if (token === citedTokens[citedIndex]) {
      citedIndex += 1
      continue
    }

    if (!shellNoiseTokenCanBeIgnored(token)) return false
  }

  return citedIndex === citedTokens.length
}

function shellNoiseTokensCanBeIgnored(tokens: readonly string[]): boolean {
  if (isEmpty(tokens)) return true

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (shellNoiseTokenCanBeIgnored(token)) continue
    if (isSplitShellRedirectionOperator(token)) {
      index += 1
      continue
    }
    return false
  }

  return true
}

function shellNoiseTokenCanBeIgnored(token: string): boolean {
  return isInlineShellRedirection(token) || isShellOptionToken(token)
}

function isInlineShellRedirection(token: string): boolean {
  return /^(?:\d*)>(?:&\d|>?.+)$/u.test(token) || /^(?:\d*)<.+$/u.test(token)
}

function isSplitShellRedirectionOperator(token: string): boolean {
  return /^(?:\d*)(?:>|>>|<|<<|>&|<&)$/u.test(token)
}

function isShellOptionToken(token: string): boolean {
  return /^-{1,2}[A-Za-z0-9][A-Za-z0-9._:-]*(?:=.*)?$/u.test(token)
}

function splitCommandEvidenceSegments(value: string): string[] {
  let parts = [value]
  for (const separator of CommandSegmentSeparators) {
    parts = parts.flatMap((part) => part.split(separator))
  }

  return parts
    .map((part) => part.trim())
    .filter((part) => !!part && !part.startsWith('#'))
}

function tokenizeCommandEvidenceSegment(value: string): string[] {
  return stripCommandEvidenceStatusSuffix(value)
    .trim()
    .replace(/["']/gu, '')
    .split(/\s+/u)
    .filter(Boolean)
}

function stripCommandEvidenceStatusSuffix(value: string): string {
  return value.split(/\s+->\s+/u)[0] ?? value
}

export {
  commandEvidenceMatches,
  type CommandEvidenceMatchOptions,
  commandEvidenceSegmentMatches,
  splitCommandEvidenceSegments,
  tokenizeCommandEvidenceSegment,
}
