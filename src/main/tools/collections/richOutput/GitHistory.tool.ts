import { execa } from 'execa'
import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

import { toolRequiresWorkspace } from './Helpers'
import type { GitCommitsInput } from './GitHistory'

/** 读取当前工作区最近 Git 提交。 */
const getGitCommits: VelaTool<GitCommitsInput> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '列出当前工作区最近 Git 提交。',
    suitable: ['需要查看提交历史、作者、日期、主题或 refs。'],
    forbidden: ['不要用它读取工作树 diff；diff 用对应 Git 工具。'],
    usage: ['可传 limit、author、since 或 path 过滤。'],
    examples: ['查看最近提交：get_git_commits({ limit: 20, since: "2 weeks ago" })。'],
    notes: ['在 active workspace 内执行 git log。'],
  }),
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe(
      parameterDescription({
        description: '最多返回多少条提交。',
      })
    ),
    author: z.string().min(1).max(120).optional().describe(
      parameterDescription({
        description: '可选 git author 过滤条件。',
      })
    ),
    since: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe(
        parameterDescription({
          description: '可选 git --since 过滤值。',
          notes: ['例如 2 weeks ago。'],
        })
      ),
    path: z.string().min(1).max(1000).optional().describe(
      parameterDescription({
        description: '可选仓库相对路径过滤条件。',
      })
    ),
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
      // execa 默认走 file+args（不拼 shell）避免注入，cwd 固定在 active workspace；
      // cancelSignal 把工具的中断意图直传给子进程，超出 maxBuffer 时也会抛错。
      const { stdout } = await execa('git', args, {
        cwd: ctx.workspace.getRootPath(),
        maxBuffer: 1024 * 1024,
        cancelSignal: ctx.abortSignal,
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
