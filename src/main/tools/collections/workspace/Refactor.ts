/**
 * IDE-level refactor tools: search-replace across files, symbol rename, move file.
 *
 * All file mutations now use the @velaros/workspace kernel transaction model:
 * collect all file changes in memory → single prepareEdit → single applyEdit.
 * This gives the user one approval dialog and one rollback point for the whole
 * operation instead of a stream of individual file writes.
 */
import nodePath from 'node:path'

import { z } from 'zod'

import type { ToolCapabilitySchema } from '@velaros/core/types'
import { withApprovalContext } from '@velaros/workspace/velaros'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation } from './Helpers'
import type { VelaTool } from './Types'

const NonTransactionalWorkspaceWriteCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'non-transactional',
    arbitraryRead: true,
  },
  concurrency: 'unsafe',
  phaseHints: [],
  reason: 'legacy non-transactional workspace refactor wrapper',
} satisfies ToolCapabilitySchema

// ---------------------------------------------------------------------------
// 1. search_replace_in_files
// ---------------------------------------------------------------------------

const searchReplaceInFiles: VelaTool<{
  search: string
  replace: string
  glob?: string
  path?: string
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  wholeWord?: boolean
  dryRun?: boolean
  limit?: number
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      'Search and replace text across all workspace files, equivalent to IDE "Replace in Files" (Ctrl+Shift+R). ' +
      'Searches for all matches first, then writes all changes as a single atomic transaction. ' +
      'Use dryRun:true to preview matches before writing. ' +
      'Use glob or extensions to narrow the scope. ' +
      'Prefer this over per-file edits for large refactors (renaming constants, interface names, path prefixes).',
  }),
  schema: z.object({
    search: z.string().min(1).describe('Text to search for; treated as regex when regex:true'),
    replace: z.string().describe('Replacement text; supports $1 $2 capture groups when regex:true'),
    glob: z.string().optional().describe('Optional glob filter, e.g. **/*.ts or src/**/*.tsx'),
    path: z.string().optional().describe('Optional starting directory relative to workspace root'),
    extensions: z
      .array(z.string())
      .optional()
      .describe('Optional extension filter, e.g. ["ts","tsx"]'),
    caseSensitive: z.boolean().optional().default(false),
    regex: z.boolean().optional().default(false),
    wholeWord: z
      .boolean()
      .optional()
      .default(false)
      .describe('Match whole identifiers only (adds \\b boundaries)'),
    dryRun: z.boolean().optional().default(false),
    limit: z.number().int().positive().max(500).optional().default(200),
    cwd: z.string().optional(),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: NonTransactionalWorkspaceWriteCapability,
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: 'search and replace across files',
      targetPath: input.path,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const searchPattern = input.wholeWord ? `\\b${escapeRegex(input.search)}\\b` : input.search
      const matches = await ctx.workspace.searchInFiles({
        query: searchPattern,
        path: input.path,
        glob: input.glob,
        extensions: input.extensions,
        caseSensitive: input.caseSensitive,
        regex: input.regex || input.wholeWord,
        limit: (input.limit ?? 200) * 10,
        maxResultsPerFile: 200,
      })

      if (matches.length === 0) {
        return {
          changed: false,
          matchCount: 0,
          fileCount: 0,
          message: `No matches for: ${input.search}`,
        }
      }

      const byFile = new Map<string, typeof matches>()
      for (const m of matches) {
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        const preview = Array.from(byFile.entries())
          .slice(0, 20)
          .map(([p, ms]) => ({
            path: p,
            matchCount: ms.length,
            samples: ms.slice(0, 3).map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
          }))
        return {
          changed: false,
          dryRun: true,
          matchCount: matches.length,
          fileCount: byFile.size,
          preview,
        }
      }

      const searchRegex = new RegExp(
        input.wholeWord
          ? `\\b${escapeRegex(input.search)}\\b`
          : input.regex
            ? input.search
            : escapeRegex(input.search),
        `${input.caseSensitive ? '' : 'i'}g`
      )

      // Collect all replacements in memory
      const operations: Array<{
        operation: { type: 'replace_text'; oldText: string; newText: string }
      }> = []
      const skipped: string[] = []
      let totalReplacements = 0

      const kernel = await ctx.workspace.kernel()
      for (const [filePath] of byFile) {
        const readResult = await kernel.read({ path: filePath })
        const before = readResult.content ?? ''
        if (!before || readResult.snapshot.isBinary) {
          skipped.push(`${filePath}: not readable, skipped`)
          continue
        }
        const after = before.replace(searchRegex, input.replace)
        if (before !== after) {
          const count = (before.match(searchRegex) ?? []).length
          totalReplacements += count
          // Using replace_text with the full oldText gives implicit revision protection:
          // if another session modified the file between our read and this write,
          // prepareEdit will throw because oldText won't match.
          operations.push({ operation: { type: 'replace_text', oldText: before, newText: after } })
        }
      }

      if (operations.isEmpty) {
        return {
          changed: false,
          matchCount: matches.length,
          fileCount: 0,
          message: 'No files changed after replacement',
        }
      }

      const tx = await kernel.prepareEdit({ operations })
      const result = await withApprovalContext(
        { execution: ctx.execution, abortSignal: ctx.abortSignal },
        () => kernel.applyEdit({ transactionId: tx.transactionId })
      )

      return {
        changed: true,
        changedFiles: result.changedFiles.length,
        totalReplacements,
        changedPaths: result.changedFiles.slice(0, 30),
        transactionId: result.transactionId,
        skipped: !skipped.isEmpty ? skipped : undefined,
        message: `Replaced in ${result.changedFiles.length} files (${totalReplacements} replacements)`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 2. rename_symbol
// ---------------------------------------------------------------------------

const renameSymbol: VelaTool<{
  oldName: string
  newName: string
  extensions?: string[]
  path?: string
  includeComments?: boolean
  includeStrings?: boolean
  dryRun?: boolean
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      'Rename a symbol (variable, function, class, interface, constant) across the entire project, ' +
      'equivalent to IDE Rename (Shift+F6). Uses word-boundary matching to avoid renaming longer ' +
      'identifiers that contain the symbol name. All changes are committed as a single atomic transaction. ' +
      'Use dryRun:true to preview the scope before committing.',
  }),
  schema: z.object({
    oldName: z.string().min(1).describe('Current symbol name (must be a valid JS/TS identifier)'),
    newName: z.string().min(1).describe('New symbol name'),
    extensions: z
      .array(z.string())
      .optional()
      .default(['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs']),
    path: z.string().optional().describe('Optional directory scope relative to workspace root'),
    includeComments: z.boolean().optional().default(true),
    includeStrings: z.boolean().optional().default(false),
    dryRun: z.boolean().optional().default(false),
    cwd: z.string().optional(),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: NonTransactionalWorkspaceWriteCapability,
  async execute(input, ctx) {
    if (!/^[$_a-zA-Z][$_a-zA-Z0-9]*$/.test(input.oldName))
      return { error: `"${input.oldName}" is not a valid JS/TS identifier` }
    if (!/^[$_a-zA-Z][$_a-zA-Z0-9]*$/.test(input.newName))
      return { error: `"${input.newName}" is not a valid JS/TS identifier` }

    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: 'rename symbol across project',
      targetPath: input.path,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const matches = await ctx.workspace.searchInFiles({
        query: `\\b${escapeRegex(input.oldName)}\\b`,
        path: input.path,
        extensions: input.extensions ?? ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'],
        regex: true,
        caseSensitive: true,
        limit: 5000,
        maxResultsPerFile: 500,
      })

      if (matches.length === 0) {
        return {
          changed: false,
          matchCount: 0,
          fileCount: 0,
          message: `Symbol "${input.oldName}" not found`,
        }
      }

      const byFile = new Map<string, typeof matches>()
      for (const m of matches) {
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        const preview = Array.from(byFile.entries())
          .slice(0, 20)
          .map(([p, ms]) => ({
            path: p,
            matchCount: ms.length,
            samples: ms.slice(0, 3).map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
          }))
        return {
          changed: false,
          dryRun: true,
          matchCount: matches.length,
          fileCount: byFile.size,
          preview,
        }
      }

      const wordBoundaryRegex = new RegExp(`\\b${escapeRegex(input.oldName)}\\b`, 'g')
      const operations: Array<{
        operation: { type: 'replace_text'; oldText: string; newText: string }
      }> = []
      const skipped: string[] = []
      let totalReplacements = 0

      const kernel = await ctx.workspace.kernel()
      for (const [filePath] of byFile) {
        const readResult = await kernel.read({ path: filePath })
        const before = readResult.content ?? ''
        if (!before || readResult.snapshot.isBinary) {
          skipped.push(`${filePath}: too large, skipped`)
          continue
        }
        const count = (before.match(wordBoundaryRegex) ?? []).length
        const after = before.replace(wordBoundaryRegex, input.newName)
        if (before !== after) {
          totalReplacements += count
          operations.push({ operation: { type: 'replace_text', oldText: before, newText: after } })
        }
      }

      if (operations.isEmpty) {
        return {
          changed: false,
          matchCount: matches.length,
          fileCount: 0,
          message: 'No files changed',
        }
      }

      const tx = await kernel.prepareEdit({ operations })
      const result = await withApprovalContext(
        { execution: ctx.execution, abortSignal: ctx.abortSignal },
        () => kernel.applyEdit({ transactionId: tx.transactionId })
      )

      return {
        changed: true,
        changedFiles: result.changedFiles.length,
        totalReplacements,
        changedFileList: result.changedFiles.slice(0, 30),
        transactionId: result.transactionId,
        skipped: !skipped.isEmpty ? skipped : undefined,
        message: `Renamed "${input.oldName}" → "${input.newName}" in ${result.changedFiles.length} files (${totalReplacements} occurrences)`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 3. move_file
// ---------------------------------------------------------------------------

const moveFileUpdateImports: VelaTool<{
  fromPath: string
  toPath: string
  updateImports?: boolean
  dryRun?: boolean
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      'Move or rename a file and automatically update all import/require paths that reference it, ' +
      'equivalent to IDE Move/Rename (F6). ' +
      'Collects all affected importers, computes new relative paths, then commits all changes ' +
      '(import updates + file rename) as a single atomic transaction. ' +
      'Use dryRun:true to preview the impact before committing.',
  }),
  schema: z.object({
    fromPath: z.string().min(1).describe('Current file path relative to workspace root'),
    toPath: z.string().min(1).describe('Target file path relative to workspace root'),
    updateImports: z
      .boolean()
      .optional()
      .default(true)
      .describe('Auto-update import paths (default: true)'),
    dryRun: z.boolean().optional().default(false),
    cwd: z.string().optional(),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: NonTransactionalWorkspaceWriteCapability,
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: 'move file and update imports',
      targetPath: input.fromPath,
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const runAction = async () => {
      const rootPath = ctx.workspace.getRootPath()
      const fromAbs = nodePath.resolve(rootPath, input.fromPath)
      const toAbs = nodePath.resolve(rootPath, input.toPath)
      const fromBareName = nodePath.basename(input.fromPath).replace(/\.[^.]+$/, '')

      const importMatches = await ctx.workspace.searchInFiles({
        query: escapeRegex(fromBareName),
        extensions: ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'],
        regex: false,
        caseSensitive: true,
        limit: 2000,
        maxResultsPerFile: 100,
      })

      const importPattern = /(?:import|require|from)\s*['"`]([^'"`]+)['"`]/
      const relevantMatches = importMatches.filter((m) => {
        if (m.path === input.fromPath) return false
        if (!importPattern.test(m.excerpt)) return false
        const match = m.excerpt.match(/['"`]([^'"`]+)['"`]/)
        if (!match) return false
        const ip = match[1]
        return (
          ip.endsWith(`/${fromBareName}`) ||
          ip.endsWith(`/${nodePath.basename(input.fromPath)}`) ||
          ip === fromBareName ||
          ip === `./${fromBareName}`
        )
      })

      const byFile = new Map<string, typeof relevantMatches>()
      for (const m of relevantMatches) {
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        return {
          changed: false,
          dryRun: true,
          fromPath: input.fromPath,
          toPath: input.toPath,
          affectedImporters: byFile.size,
          preview: Array.from(byFile.entries())
            .slice(0, 20)
            .map(([p, ms]) => ({
              path: p,
              lines: ms.map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
            })),
        }
      }

      // Build all operations: import updates + rename_file
      const operations: Array<{ operation: Record<string, unknown> }> = []
      const skipped: string[] = []
      const kernel = await ctx.workspace.kernel()

      if (input.updateImports ?? true) {
        for (const [filePath] of byFile) {
          const readResult = await kernel.read({ path: filePath })
          const originalContent = readResult.content ?? ''
          if (!originalContent || readResult.snapshot.isBinary) {
            skipped.push(`${filePath}: too large, skipped`)
            continue
          }

          const importerDir = nodePath.dirname(nodePath.resolve(rootPath, filePath))
          const oldRel = toRelativeImportPath(fromAbs, importerDir)
          const newRel = toRelativeImportPath(toAbs, importerDir)
          const oldBare = oldRel.replace(/\.[^.]+$/, '')
          const newBare = newRel.replace(/\.[^.]+$/, '')

          let updatedContent = originalContent
          for (const [oldP, newP] of [
            [oldRel, newRel],
            [oldBare, newBare],
          ] as Array<[string, string]>) {
            const regex = new RegExp(`(['"\`])${escapeRegex(oldP)}(['"\`])`, 'g')
            updatedContent = updatedContent.replace(regex, `$1${newP}$2`)
          }

          if (updatedContent !== originalContent) {
            // replace_text with full file content for implicit revision protection
            operations.push({
              operation: {
                type: 'replace_text',
                oldText: originalContent,
                newText: updatedContent,
              },
            })
          }
        }
      }

      // Add the file rename as the last operation
      operations.push({
        operation: { type: 'rename_file', from: input.fromPath, to: input.toPath },
      })

      const tx = await kernel.prepareEdit({ operations } as any)
      const result = await withApprovalContext(
        { execution: ctx.execution, abortSignal: ctx.abortSignal },
        () => kernel.applyEdit({ transactionId: tx.transactionId })
      )

      return {
        changed: true,
        fromPath: input.fromPath,
        toPath: input.toPath,
        updatedImporters: result.changedFiles.filter((f) => f !== input.toPath),
        transactionId: result.transactionId,
        skipped: !skipped.isEmpty ? skipped : undefined,
        message: `Moved "${input.fromPath}" → "${input.toPath}", updated ${result.changedFiles.length - 1} importer(s)`,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export const ideRefactorTools = {
  search_replace_in_files: searchReplaceInFiles,
  rename_symbol: renameSymbol,
  move_file: moveFileUpdateImports,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function toRelativeImportPath(targetAbs: string, fromDir: string): string {
  const rel = nodePath.relative(fromDir, targetAbs)
  return rel.startsWith('.') ? rel : `./${rel}`
}
