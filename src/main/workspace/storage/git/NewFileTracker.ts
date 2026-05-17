import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import { execa } from 'execa'

import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'

import { shellEnvService } from '../../../storage/core/ShellEnv'

interface GitNewFileTrackResult {
  rootPath: string
  repository: boolean
  requestedPaths: string[]
  trackedPaths: string[]
  skippedPaths: string[]
  error: string | null
}

/**
 * Best-effort protection for newly created project files.
 *
 * The tracker only stages files that Git already sees as untracked and
 * non-ignored. Existing tracked files, ignored files, directories and
 * non-repository roots are skipped so ordinary file creation keeps working.
 */
class GitNewFileTracker {
  private readonly log = Log.tag('GitNewFileTracker')

  async trackNewFiles(rootPath: string, paths: readonly string[]): Promise<GitNewFileTrackResult> {
    const normalizedRoot = resolve(rootPath)
    const requestedPaths = this.normalizeCandidatePaths(normalizedRoot, paths)
    const result: GitNewFileTrackResult = {
      rootPath: normalizedRoot,
      repository: false,
      requestedPaths,
      trackedPaths: [],
      skippedPaths: [],
      error: null,
    }

    if (!requestedPaths.length) {
      return result
    }

    try {
      const gitRoot = await this.findGitRoot(normalizedRoot)
      if (!gitRoot) {
        result.skippedPaths = requestedPaths
        return result
      }

      result.repository = true
      const existingFiles = await this.filterExistingFiles(requestedPaths)
      if (!existingFiles.length) {
        result.skippedPaths = requestedPaths
        return result
      }

      const relativePaths = this.toGitRelativePaths(gitRoot, existingFiles)
      const untrackedPaths = await this.listUntrackedPaths(gitRoot, relativePaths)
      if (!untrackedPaths.length) {
        result.skippedPaths = requestedPaths
        return result
      }

      await this.runGit(gitRoot, ['add', '--', ...untrackedPaths])
      result.trackedPaths = untrackedPaths
      const tracked = new Set(untrackedPaths)
      result.skippedPaths = relativePaths.filter((path) => !tracked.has(path))
      return result
    } catch (error) {
      const message = this.getErrorMessage(error)
      result.error = message
      result.skippedPaths = requestedPaths
      this.log.warn('Failed to auto-track new git files', {
        rootPath: normalizedRoot,
        paths: requestedPaths,
        error: message,
      })
      return result
    }
  }

  private normalizeCandidatePaths(rootPath: string, paths: readonly string[]): string[] {
    const normalized = new Set<string>()
    for (const path of paths) {
      const trimmedPath = path.trim()
      if (!trimmedPath) {
        continue
      }

      const absolutePath = isAbsolute(trimmedPath)
        ? resolve(trimmedPath)
        : resolve(rootPath, trimmedPath)
      if (getRelativePathInsideRoot(rootPath, absolutePath) === null) {
        continue
      }
      normalized.add(absolutePath)
    }
    return [...normalized]
  }

  private async findGitRoot(rootPath: string): Promise<string | null> {
    try {
      const output = await this.runGit(rootPath, ['rev-parse', '--show-toplevel'])
      return output.trim() ? resolve(output.trim()) : null
    } catch {
      return null
    }
  }

  private async filterExistingFiles(paths: readonly string[]): Promise<string[]> {
    const files: string[] = []
    for (const path of paths) {
      const fileStats = await stat(path).catch(() => null)
      if (fileStats?.isFile()) {
        files.push(await realpath(path).catch(() => path))
      }
    }
    return files
  }

  private toGitRelativePaths(gitRoot: string, paths: readonly string[]): string[] {
    const normalized = new Set<string>()
    for (const path of paths) {
      const relativePath = getRelativePathInsideRoot(gitRoot, path)
      if (relativePath && relativePath !== '.') {
        normalized.add(toPortableRelativePath(relativePath))
      }
    }
    return [...normalized]
  }

  private async listUntrackedPaths(
    gitRoot: string,
    relativePaths: readonly string[]
  ): Promise<string[]> {
    if (!relativePaths.length) {
      return []
    }

    const output = await this.runGit(gitRoot, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      ...relativePaths,
    ])
    return output.split('\0').filter(Boolean)
  }

  private async runGit(cwd: string, args: string[]): Promise<string> {
    const shellEnv = await shellEnvService.getShellEnv()
    const { stdout } = await execa('git', args, {
      cwd,
      env: shellEnv,
      maxBuffer: 1024 * 1024,
    })
    return stdout
  }

  private getErrorMessage(error: unknown): string {
    if (typeof error !== 'object' || error === null) {
      return String(error)
    }

    const stderr = 'stderr' in error ? String(error.stderr ?? '').trim() : ''
    const stdout = 'stdout' in error ? String(error.stdout ?? '').trim() : ''
    const message = 'message' in error ? String(error.message ?? '').trim() : ''
    return stderr || stdout || message || 'unknown error'
  }
}

export { GitNewFileTracker }
export type { GitNewFileTrackResult }
