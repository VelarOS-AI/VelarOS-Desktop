/**
 * officeShared.ts
 *
 * Office 工具集的共享类型、Zod 基础 schema 和文件系统辅助函数。
 * 所有 Office 子模块（Word / PPT / Excel / PDF）均依赖此模块；
 * 本模块不依赖任何具体 Office 子模块。
 *
 * 分层：ToolTypes → officeShared → {wordTool, presentationTool, spreadsheetTool, pdfTools}
 */

import { copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import { AppError } from '@shared/error'
import { getRelativePathInsideRoot } from '@shared/utils/PathContainmentHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
} from '@shared/constants/workspaceVisibility'
import type {
  SystemCommandResult,
  SystemEnvironmentCommandAvailability,
  SystemToolInstallAlternative,
  SystemToolInstallSuggestion,
} from '@shared/types'
import type { ToolContext, VelaTool, WorkspaceAuthorizationDecision } from '../../ToolTypes'

// ─── re-export so sub-modules don't need separate imports ──────────────────────
export { tmpdir, basename, dirname, extname, isAbsolute, join, resolve, sep }
export { writeFile, mkdir, mkdtemp, copyFile, readdir, rm }
export { z }
export { AppError }
export type { ToolContext, VelaTool }

// ─── Internal types ────────────────────────────────────────────────────────────

export type OfficeToolContext = ToolContext

export const requireFromOfficeModule = createRequire(import.meta.url)

// ─── Shared result helpers ─────────────────────────────────────────────────────

export function buildWorkspaceMutationSkippedResult(
  authorization: WorkspaceAuthorizationDecision
): Record<string, unknown> {
  return {
    approved: false,
    skipped: true,
    changed: false,
    rootPath: authorization.rootPath,
    rejectionMessage: authorization.rejectionMessage,
    message: authorization.message,
  }
}

export type OfficeOutput = {
  path: string
  bytes: number
  created: boolean
  changed: boolean
  kind: 'docx' | 'pptx' | 'xlsx' | 'pdf'
}

// ─── Shared Zod schema helpers ─────────────────────────────────────────────────

export const outputPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输出文件路径，支持相对当前工作区的路径；无扩展名时会自动补齐')

// ─── Path & workspace helpers ──────────────────────────────────────────────────

export function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

export async function runWithDirectory<T>(
  ctx: OfficeToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) return action()
  return ctx.workspace.runInDirectory(cwd, action)
}

export function normalizeExtensionPath(
  rootPath: string,
  outputPath: string,
  extension: string
): string {
  const trimmedPath = outputPath.trim()
  if (!trimmedPath) throw new AppError('VALIDATION', '输出路径不能为空。')

  const basePath = isAbsolute(trimmedPath) ? resolve(trimmedPath) : resolve(rootPath, trimmedPath)
  const currentExtension = extname(basePath).toLowerCase()

  if (currentExtension && currentExtension !== extension) {
    throw new AppError('VALIDATION', `输出文件扩展名必须是 ${extension}。`)
  }

  const resolvedPath = currentExtension ? basePath : `${basePath}${extension}`
  assertOfficePathInsideWorkspace(rootPath, resolvedPath, outputPath)

  return resolvedPath
}

export function assertOfficePathInsideWorkspace(
  rootPath: string,
  resolvedPath: string,
  originalPath: string
): void {
  const relativePath = getRelativePathInsideRoot(rootPath, resolvedPath)
  if (!relativePath) {
    throw new AppError('PERMISSION', `路径超出工作区范围：${originalPath}`)
  }

  const segments = relativePath.split(sep).filter(Boolean)
  if (
    segments.some((s) => isInternalWorkspaceEntryName(s) || isInternalWorkspaceDirectoryName(s))
  ) {
    throw new AppError('PERMISSION', `路径属于内部保留工作区，模型不可访问：${originalPath}`)
  }
}

export async function prepareOfficeOutputPath(
  ctx: OfficeToolContext,
  outputPath: string,
  extension: string,
  overwrite?: boolean
): Promise<{ path: string; created: boolean }> {
  const resolvedPath = normalizeExtensionPath(ctx.workspace.getRootPath(), outputPath, extension)
  const existing = await getFileStats(resolvedPath)
  if (existing && !existing.isFile()) {
    throw new AppError('VALIDATION', `目标路径不是文件：${outputPath}`)
  }
  if (existing && overwrite !== true) {
    throw new AppError(
      'VALIDATION',
      `文件已存在，覆盖写入需要显式设置 overwrite=true：${outputPath}`
    )
  }
  await mkdir(dirname(resolvedPath), { recursive: true })
  return { path: resolvedPath, created: !existing }
}

export async function resolveOfficeInputPathWithExtensions(
  ctx: OfficeToolContext,
  inputPath: string,
  extensions: string[]
): Promise<string> {
  const trimmedPath = inputPath.trim()
  if (!trimmedPath) throw new AppError('VALIDATION', '输入路径不能为空。')

  const resolvedPath = isAbsolute(trimmedPath)
    ? resolve(trimmedPath)
    : resolve(ctx.workspace.getRootPath(), trimmedPath)
  const currentExtension = extname(resolvedPath).toLowerCase()
  if (!extensions.includes(currentExtension)) {
    throw new AppError('VALIDATION', `输入文件扩展名必须是 ${extensions.join(' 或 ')}。`)
  }

  assertOfficePathInsideWorkspace(ctx.workspace.getRootPath(), resolvedPath, inputPath)
  const existing = await getFileStats(resolvedPath)

  if (!existing?.isFile()) {
    throw new AppError('VALIDATION', `输入文件不存在或不是文件：${inputPath}`)
  }

  return resolvedPath
}

export async function resolveOfficeInputPath(
  ctx: OfficeToolContext,
  inputPath: string,
  extension: string
): Promise<string> {
  return resolveOfficeInputPathWithExtensions(ctx, inputPath, [extension])
}

export async function getFileStats(
  path: string
): Promise<Awaited<ReturnType<typeof stat>> | null> {
  try {
    return await stat(path)
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'
    ) {
      return null
    }
    throw error
  }
}

export async function writeOfficeBuffer(
  prepared: { path: string; created: boolean },
  data: Buffer | Uint8Array,
  kind: OfficeOutput['kind']
): Promise<OfficeOutput> {
  await writeFile(prepared.path, data)
  const fileStats = await stat(prepared.path)
  return {
    path: prepared.path,
    bytes: fileStats.size,
    created: prepared.created,
    changed: true,
    kind,
  }
}

export async function copyOfficeOutput(
  prepared: { path: string; created: boolean },
  sourcePath: string,
  kind: OfficeOutput['kind']
): Promise<OfficeOutput> {
  await copyFile(sourcePath, prepared.path)
  const fileStats = await stat(prepared.path)
  return {
    path: prepared.path,
    bytes: fileStats.size,
    created: prepared.created,
    changed: true,
    kind,
  }
}

// ─── System command helpers ────────────────────────────────────────────────────

export function quoteShellArg(value: string): string {
  return platformCompatibility.quoteShellArg(value)
}

export function commandExecutable(command: SystemEnvironmentCommandAvailability): string {
  return command.path ? quoteShellArg(command.path) : command.name
}

export async function findAvailableCommand(
  ctx: OfficeToolContext,
  commands: string[]
): Promise<SystemEnvironmentCommandAvailability | null> {
  const inspection = await ctx.system.inspectEnvironment(commands)
  const byName = new Map(inspection.commands.map((command) => [command.name, command]))

  for (const commandName of commands) {
    const command = byName.get(commandName)
    if (command?.available) {
      return command
    }
  }

  return null
}

export function buildMissingSystemToolResult(input: {
  ctx: OfficeToolContext
  command: string
  reason: string
  message: string
  alternatives?: SystemToolInstallAlternative[]
}): {
  changed: false
  skipped: true
  missingCommand: string
  message: string
  systemToolSuggestion: SystemToolInstallSuggestion | null
} {
  const suggestion = input.ctx.system.createSystemToolInstallSuggestion({
    command: input.command,
    reason: input.reason,
    scope: input.ctx.hasWorkspaceRoot() ? 'workspace' : 'system',
  })

  return {
    changed: false,
    skipped: true,
    missingCommand: input.command,
    message: input.message,
    systemToolSuggestion: suggestion ? { ...suggestion, alternatives: input.alternatives } : null,
  }
}

export function createBrowserOnlineAlternative(input: {
  zhDescription: string
  enDescription: string
  zhDraft: string
  enDraft: string
}): SystemToolInstallAlternative {
  return {
    id: 'browser-online',
    label: {
      'zh-CN': '用浏览器线上处理',
      'en-US': 'Use browser online',
    },
    description: {
      'zh-CN': input.zhDescription,
      'en-US': input.enDescription,
    },
    draft: {
      'zh-CN': input.zhDraft,
      'en-US': input.enDraft,
    },
  }
}

export async function findGeneratedPdf(
  tempDir: string,
  expectedName: string
): Promise<string | null> {
  const expectedPath = join(tempDir, expectedName)
  const expectedStats = await getFileStats(expectedPath)
  if (expectedStats?.isFile()) {
    return expectedPath
  }

  const entries = await readdir(tempDir).catch(() => [])
  const pdfEntry = entries.find((entry) => extname(entry).toLowerCase() === '.pdf')
  return pdfEntry ? join(tempDir, pdfEntry) : null
}

export async function runOfficeSystemCommand(
  ctx: OfficeToolContext,
  command: string,
  cwd: string,
  timeoutMs = 120_000
): Promise<SystemCommandResult> {
  return ctx.system.runCommand(
    command,
    {
      cwd,
      timeoutMs,
      maxOutputChars: 20_000,
    },
    false
  )
}

export function createCommandFailureResult(input: {
  outputPath: string
  kind: OfficeOutput['kind']
  operation: string
  commandResult: SystemCommandResult
}): Record<string, unknown> {
  return {
    changed: false,
    kind: input.kind,
    outputPath: input.outputPath,
    commandResult: input.commandResult,
    message: `${input.operation}失败：外部命令退出码 ${input.commandResult.exitCode ?? 'unknown'}。请查看 stdout/stderr。`,
  }
}
