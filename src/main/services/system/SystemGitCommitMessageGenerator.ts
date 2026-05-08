import { streamText } from 'ai'
import { AppError } from '@shared/error'
import type { AppLocale, WorkspaceGitLineStats, WorkspaceGitStatusResult } from '@shared/types'
import { AgentModelResolver } from '../../agent/AgentModelResolver'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ConfigService } from '../config/ConfigService'

const AiSdkMaxRetries = 0
const GitCommitMessageDiffMaxChars = 60_000
const GitCommitMessageMaxFiles = 120
const GitCommitMessageSubjectMaxChars = 72

/**
 * Git 提交信息生成器。
 *
 * 使用当前模型根据 Git status、行数统计和 diff 生成一行提交标题。
 * 任何模型或 Git diff 错误都会吞掉并返回 null，让提交流程回退到本地默认信息。
 */
class SystemGitCommitMessageGenerator {
  private readonly log = Log.tag('SystemGitCommitMessageGenerator')
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly configService: ConfigService
  ) {}

  /**
   * 生成提交信息。
   *
   * paths 存在时只根据这些文件的状态和 diff 生成；工作区没有相关改动时返回 null。
   */
  async generate(
    sessionId: string,
    locale: AppLocale,
    paths?: readonly string[]
  ): Promise<string | null> {
    try {
      const snapshot = await this.workspaceRootService.runWithSessionContext(
        sessionId,
        async () => {
          const status = await this.workspaceDomainService.getGitStatus()
          const lineStats = await this.workspaceDomainService.getGitLineStats()
          const diff = await this.getCommitMessageDiff(paths)

          return {
            status: this.scopeCommitMessageStatus(status, paths),
            lineStats,
            diff,
          }
        }
      )

      if (snapshot.status.isClean) {
        return null
      }

      // 模型配置沿用聊天配置；这里只请求一行短文本，不进行重试。
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
      return this.normalizeCommitMessage(
        await this.generateCommitMessageText({
          model: runtime.provider(runtime.model, runtime.modelRequestOptions),
          prompt: this.buildCommitMessagePrompt(snapshot, locale),
          locale,
        })
      )
    } catch (error) {
      this.log.debug('model commit message generation failed; using fallback message', {
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  /** 调用 AI SDK 流式生成提交信息文本。 */
  private async generateCommitMessageText(args: {
    model: Parameters<typeof streamText>[0]['model']
    prompt: string
    locale: AppLocale
  }): Promise<string> {
    const stream = streamText({
      model: args.model,
      system: [
        'You write concise Git commit subject lines.',
        'Return exactly one line. Do not wrap it in quotes. Do not output markdown.',
        'Use imperative mood when writing English. Keep it under 72 characters.',
        args.locale === 'zh-CN'
          ? 'Prefer concise Simplified Chinese unless the changed files are clearly English-only.'
          : 'Prefer concise English unless the changed files are clearly Chinese-only.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: args.prompt,
        },
      ],
      maxRetries: AiSdkMaxRetries,
      onError: () => undefined,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
      // 过长输出没有继续读取价值，提前停止并交给 normalize 截断。
      if (text.length > GitCommitMessageSubjectMaxChars * 3) {
        break
      }
    }

    return text
  }

  /**
   * 获取提交信息生成用 diff。
   *
   * 指定 paths 时按文件平均分配字符预算；单个文件 diff 获取失败不会影响其他文件。
   */
  private async getCommitMessageDiff(paths?: readonly string[]): Promise<string> {
    try {
      const scopedPaths = this.normalizeCommitMessagePaths(paths)
      if (scopedPaths.length) {
        const maxCharsPerFile = Math.max(
          1000,
          Math.floor(GitCommitMessageDiffMaxChars / scopedPaths.length)
        )
        const diffs = await Promise.all(
          scopedPaths.map((path) =>
            this.workspaceDomainService
              .getGitDiff({
                path,
                maxChars: maxCharsPerFile,
              })
              .then((result) => result.diff)
              .catch(() => '')
          )
        )
        return diffs.filter(Boolean).join('\n')
      }

      return (
        await this.workspaceDomainService.getGitDiff({
          maxChars: GitCommitMessageDiffMaxChars,
        })
      ).diff
    } catch (error) {
      this.log.debug('git diff unavailable for commit message generation', {
        error: AppError.getMessage(error),
      })
      return ''
    }
  }

  /** 标准化并去重 paths。 */
  private normalizeCommitMessagePaths(paths?: readonly string[]): string[] {
    if (!paths?.length) {
      return []
    }

    return [...new Set(paths.map((path) => path.trim()).filter(Boolean))]
  }

  /** 将 Git status 限定到指定 paths 的范围内。 */
  private scopeCommitMessageStatus(
    status: WorkspaceGitStatusResult,
    paths?: readonly string[]
  ): WorkspaceGitStatusResult {
    const scopedPaths = this.normalizeCommitMessagePaths(paths)
    if (!scopedPaths.length) {
      return status
    }

    const pathSet = new Set(scopedPaths)
    const entries = status.entries.filter((entry) => pathSet.has(entry.path))
    return {
      ...status,
      isClean: entries.length === 0,
      changedFiles: entries.length,
      stagedFiles: entries.filter((entry) => entry.indexStatus !== ' ' && entry.indexStatus !== '?')
        .length,
      unstagedFiles: entries.filter(
        (entry) => entry.workTreeStatus !== ' ' && entry.workTreeStatus !== '?'
      ).length,
      untrackedFiles: entries.filter(
        (entry) => entry.indexStatus === '?' && entry.workTreeStatus === '?'
      ).length,
      entries,
    }
  }

  /** 构造模型提示词，包含仓库状态、文件列表和 diff。 */
  private buildCommitMessagePrompt(
    snapshot: {
      status: WorkspaceGitStatusResult
      lineStats: WorkspaceGitLineStats
      diff: string
    },
    locale: AppLocale
  ): string {
    const files = snapshot.status.entries
      .slice(0, GitCommitMessageMaxFiles)
      .map((entry) => `${entry.indexStatus}${entry.workTreeStatus} ${entry.path}`)
      .join('\n')
    const fileOverflow =
      snapshot.status.entries.length > GitCommitMessageMaxFiles
        ? `\n...and ${snapshot.status.entries.length - GitCommitMessageMaxFiles} more files`
        : ''
    const languageHint =
      locale === 'zh-CN' ? '请生成一行中文提交信息。' : 'Generate one English commit subject line.'

    return [
      languageHint,
      '',
      'Repository state:',
      `Branch: ${snapshot.status.branch ?? 'unknown'}`,
      `Changed files: ${snapshot.status.changedFiles}`,
      `Additions: ${snapshot.lineStats.additions}`,
      `Deletions: ${snapshot.lineStats.deletions}`,
      '',
      'Files:',
      files || '(none)',
      fileOverflow,
      '',
      'Diff:',
      snapshot.diff || '(diff unavailable; infer from file list)',
    ].join('\n')
  }

  /**
   * 清洗模型输出。
   *
   * 只取第一条非空非 markdown 行，去掉引号和“commit message:”前缀，并限制 72 字符。
   */
  private normalizeCommitMessage(rawText: string): string | null {
    const candidate = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('```'))

    if (!candidate) {
      return null
    }

    const normalized = candidate
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/^(commit message|subject|提交信息)[:：]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()

    if (!normalized) {
      return null
    }

    if (normalized.length <= GitCommitMessageSubjectMaxChars) {
      return normalized
    }

    return `${normalized.slice(0, GitCommitMessageSubjectMaxChars - 3).trimEnd()}...`
  }
}

export { GitCommitMessageSubjectMaxChars, SystemGitCommitMessageGenerator }
