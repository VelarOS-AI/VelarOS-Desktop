import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { toolRequiresWorkspace } from './RichOutputToolHelpers'

const execFileAsync = promisify(execFile)

type GitCommitsInput = {
  limit?: number
  author?: string
  since?: string
  path?: string
}

const getGitCommits: VelaTool<GitCommitsInput> = {
  description:
    'List recent git commits for the active workspace with author, date, subject, and refs.',
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe('Maximum commits to return.'),
    author: z.string().min(1).max(120).optional().describe('Optional git author filter.'),
    since: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('Optional git --since value, such as "2 weeks ago".'),
    path: z.string().min(1).max(1000).optional().describe('Optional repo-relative path filter.'),
  }),
  permissions: ['process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => true,
  execute: async ({ limit, author, since, path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const args = [
      'log',
      `-${limit ?? 12}`,
      '--date=iso-strict',
      '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%D%x1e',
    ]

    if (author) {
      args.push(`--author=${author}`)
    }
    if (since) {
      args.push(`--since=${since}`)
    }
    if (path) {
      args.push('--', path)
    }

    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: ctx.workspace.getRootPath(),
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        signal: ctx.abortSignal,
      })
      const commits = stdout
        .split('\x1e')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [hash, shortHash, authorName, authorEmail, date, subject, refs] =
            entry.split('\x1f')
          return {
            hash,
            shortHash,
            authorName,
            authorEmail,
            date,
            subject,
            refs: refs || '',
          }
        })

      return {
        count: commits.length,
        commits,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new AppError('VALIDATION', `Unable to read git commits: ${message}`)
    }
  },
}

const gitHistoryTools = {
  get_git_commits: getGitCommits,
}

export { gitHistoryTools }
