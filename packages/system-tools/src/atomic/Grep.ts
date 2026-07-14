import { realpath, stat } from 'node:fs/promises'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import { readSystemTextFile, resolveSystemPathInput } from './Filesystem.js'

export interface AtomicGrepInput {
  path: string
  pattern: string
  regex?: boolean
  caseSensitive?: boolean
  limit: number
  maxDepth?: number
  maxResultsPerFile?: number
}

export interface AtomicGrepMatch {
  path: string
  line: number
  column: number
  excerpt: string
}

export interface AtomicGrepResult {
  rootPath: string
  pattern: string
  count: number
  truncated: boolean
  matches: AtomicGrepMatch[]
}

function buildMatcher(input: AtomicGrepInput): (line: string) => Iterable<number> {
  if (input.regex) {
    const flags = input.caseSensitive ? 'g' : 'gi'
    let expression: RegExp
    try {
      expression = new RegExp(input.pattern, flags)
    } catch (err) {
      const message = AppError.getMessage(err)
      throw new AppError('VALIDATION', `Invalid regex pattern: ${message}`)
    }
    return (line) => {
      const starts: number[] = []
      expression.lastIndex = 0
      let match = expression.exec(line)
      while (match) {
        starts.push(match.index + 1)
        if (match[0].isEmpty) {
          expression.lastIndex += 1
        }
        match = expression.exec(line)
      }
      return starts
    }
  }

  const needle = input.caseSensitive ? input.pattern : input.pattern.toLowerCase()
  return function* matchLiteral(line: string) {
    const haystack = input.caseSensitive ? line : line.toLowerCase()
    let index = 0
    while (true) {
      const foundIndex = haystack.indexOf(needle, index)
      if (foundIndex === -1) return
      yield foundIndex + 1
      index = foundIndex + needle.length
    }
  }
}

function grepFileContent(
  filePath: string,
  content: string,
  matcher: (line: string) => Iterable<number>,
  perFileLimit: number
): AtomicGrepMatch[] {
  const matches: AtomicGrepMatch[] = []
  const lines = content.split(/\r?\n/)

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? ''
    let perFileCount = 0
    for (const column of matcher(line)) {
      matches.push({
        path: filePath,
        line: lineIndex + 1,
        column,
        excerpt: line.trim(),
      })
      perFileCount += 1
      if (perFileCount >= perFileLimit) break
    }
    if (perFileCount >= perFileLimit) break
  }

  return matches
}

export async function executeAtomicGrep(
  input: AtomicGrepInput,
  ctx: ToolContext
): Promise<AtomicGrepResult> {
  const resolvedPath = resolveSystemPathInput(input.path)
  // 用 stat 跟随入口 symlink，并 realpath 解析到真实路径，与 list 入口行为保持一致
  // （macOS 上 /etc → /private/etc）；否则 symlink 目录会被误判为「既非文件也非目录」而拒绝。
  const stats = await stat(resolvedPath).catch(() => null)
  if (!stats) {
    throw new AppError('NOT_FOUND', `Path not found: ${resolvedPath}`)
  }
  const rootPath = await realpath(resolvedPath).catch(() => resolvedPath)

  const matcher = buildMatcher(input)
  const perFileLimit = input.maxResultsPerFile ?? 5
  const matches: AtomicGrepMatch[] = []

  if (stats.isFile()) {
    const textFile = await readSystemTextFile(rootPath)
    matches.push(
      ...grepFileContent(rootPath, textFile.content, matcher, perFileLimit).slice(
        0,
        input.limit
      )
    )
    return {
      rootPath,
      pattern: input.pattern,
      count: matches.length,
      truncated: matches.length >= input.limit,
      matches,
    }
  }

  if (!stats.isDirectory()) {
    throw new AppError('VALIDATION', `Path must be a file or directory: ${resolvedPath}`)
  }

  const search = await ctx.system.globalSearch(
    {
      query: input.pattern,
      mode: 'content',
      rootPath,
      limit: input.limit,
      maxDepth: input.maxDepth ?? 8,
      maxResultsPerFile: perFileLimit,
      regex: input.regex,
      caseSensitive: input.caseSensitive,
    },
    ctx.abortSignal
  )

  for (const hit of search.matches ?? []) {
    matches.push({
      path: hit.path,
      line: hit.line,
      column: hit.column,
      excerpt: hit.excerpt,
    })
    if (matches.length >= input.limit) break
  }

  return {
    rootPath,
    pattern: input.pattern,
    count: matches.length,
    truncated: matches.length >= input.limit || search.truncated,
    matches,
  }
}
