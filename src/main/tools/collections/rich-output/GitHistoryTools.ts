import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { toolRequiresWorkspace } from './RichOutputToolHelpers'

const execFileAsync = promisify(execFile)

/** get_git_commits 工具入参。 */
type GitCommitsInput = {
  /** 最多返回多少条提交。 */
  limit?: number
  /** git --author 过滤。 */
  author?: string
  /** git --since 过滤。 */
  since?: string
  /** 仓库相对路径过滤。 */
  path?: string
}

/** 读取当前工作区最近 Git 提交。 */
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
    // 用不可交互的 git log 格式输出，字段间用控制字符分隔，避免提交信息里的空格干扰解析。
    const args = [
      'log',
      `-${limit ?? 12}`,
      '--date=iso-strict',
      '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%D%x1e',
    ]

    // 可选过滤条件直接追加到 git log 参数中。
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
      // execFile 避免 shell 注入，cwd 固定在 active workspace。
      const { stdout } = await execFileAsync('git', args, {
        cwd: ctx.workspace.getRootPath(),
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        signal: ctx.abortSignal,
      })
      // 每条提交用 \x1e 分隔，字段用 \x1f 分隔。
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
      // git 不可用、非仓库或参数失败时统一转成 AppError。
      const message = error instanceof Error ? error.message : String(error)
      throw new AppError('VALIDATION', `Unable to read git commits: ${message}`)
    }
  },
}

/** Git 历史工具出口。 */
const gitHistoryTools = {
  get_git_commits: getGitCommits,
}

export { gitHistoryTools }
