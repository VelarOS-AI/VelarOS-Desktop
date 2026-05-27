import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { isString } from '@velaros/core/typeGuards'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '@velaros/core/utils/CommandExecutionPolicy'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { codingToolHelper } from './Tool'
import type { VelaTool, WorkspaceToolContext } from './Types'

export async function shouldPrepareCommandWorkspaceMutation(
  ctx: WorkspaceToolContext,
  command: string,
  cwd?: string
): Promise<boolean> {
  if (!cwd?.trim() || isLikelyReadOnlyCommand(command)) {
    return false
  }

  return shouldPrepareExternalProjectMutation(ctx, cwd)
}

export async function shouldPrepareExternalProjectMutation(
  ctx: Parameters<typeof prepareWorkspaceMutation>[0],
  cwd?: string
): Promise<boolean> {
  if (!cwd?.trim()) {
    return false
  }

  const targetPath = resolveCommandCwd(ctx, cwd)
  const currentRoot = resolve(ctx.workspace.getRootPath())
  if (isSameOrChild(currentRoot, targetPath)) {
    return false
  }

  return (
    isKnownUserWorkspacePath(ctx, targetPath) || (await isLikelyProjectDirectory(ctx, targetPath))
  )
}

export function resolveCommandCwd(ctx: WorkspaceToolContext, cwd: string): string {
  return isAbsolute(cwd) ? resolve(cwd) : resolve(ctx.workspace.getRootPath(), cwd)
}

export function isKnownUserWorkspacePath(ctx: WorkspaceToolContext, targetPath: string): boolean {
  return ctx.system
    .listWorkspaceRoots()
    .some(
      (entry) =>
        entry.source === 'user' && isString(entry.path) && isSameOrChild(entry.path, targetPath)
    )
}

export async function isLikelyProjectDirectory(
  ctx: Parameters<typeof prepareWorkspaceMutation>[0],
  path: string
): Promise<boolean> {
  if (!ctx.system.discoverProjects) {
    return false
  }

  let currentPath = resolve(path)
  const rootPaths: string[] = []
  for (let depth = 0; depth < 6; depth += 1) {
    rootPaths.push(currentPath)

    const parentPath = dirname(currentPath)
    if (parentPath === currentPath) {
      break
    }
    currentPath = parentPath
  }

  const projects = await ctx.system.discoverProjects({
    rootPaths,
    maxDepth: 0,
    limit: 1,
    refresh: true,
  })
  return !projects.isEmpty
}

export function isSameOrChild(rootPath: string, targetPath: string): boolean {
  const relativePath = relative(resolve(rootPath), resolve(targetPath))
  return (
    relativePath.isEmpty ||
    (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  )
}

export function isLikelyReadOnlyCommand(command: string): boolean {
  const normalized = command.trim()
  if (
    !normalized ||
    /(?:^|[\s;&|])(?:rm|mv|cp|touch|mkdir|rmdir|chmod|chown|truncate)\b/.test(normalized)
  ) {
    return false
  }
  if (/(?:^|[\s;&|])(?:sed|perl)\b[^;&|]*\s-i(?:\s|$)/.test(normalized)) {
    return false
  }
  if (/[<>]/.test(normalized)) {
    return false
  }

  const segments = normalized.split(/\s*(?:\|\||&&|;|\|)\s*/).map((segment) => segment.trim())
  return segments.every(isLikelyReadOnlyCommandSegment)
}

export function isLikelyReadOnlyCommandSegment(segment: string): boolean {
  const tokens = segment.split(/\s+/).filter(Boolean)
  if (tokens.isEmpty) {
    return false
  }

  const commandName = tokens[0]
  if (commandName === 'find' && tokens.some((token) => token === '-delete' || token === '-exec')) {
    return false
  }

  if (commandName === 'git') {
    return GitReadOnlySubcommands.has(tokens[1] ?? '')
  }

  if (commandName === 'command' && tokens[1] === '-v') {
    return true
  }

  return ReadOnlyShellCommands.has(commandName)
}

export const ReadOnlyShellCommands = new Set([
  'cat',
  'du',
  'file',
  'find',
  'grep',
  'head',
  'ls',
  'pwd',
  'rg',
  'stat',
  'tail',
  'tree',
  'true',
  'wc',
  'which',
])

export const GitReadOnlySubcommands = new Set([
  'diff',
  'grep',
  'log',
  'ls-files',
  'rev-parse',
  'show',
  'status',
])
