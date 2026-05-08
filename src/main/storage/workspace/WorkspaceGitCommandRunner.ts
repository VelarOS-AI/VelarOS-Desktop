import { execFile } from 'child_process'
import { promisify } from 'util'
import { AppError } from '@shared/error'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const execFileAsync = promisify(execFile)

/**
 * 低层 Git 命令执行器。
 *
 * 所有 git 子命令都通过 execFile 参数数组执行，而不是拼接 shell 字符串；
 * 这样能减少命令注入风险，并确保 cwd 固定在工作区根目录。
 */
class WorkspaceGitCommandRunner {
  private readonly log = Log.tag('WorkspaceGitCommandRunner')

  constructor(private readonly workspacePathHelper: WorkspacePathHelper) {}

  /** 在工作区根目录运行 git，并把常见错误翻译成更适合上层展示的 AppError。 */
  async runGit(args: string[]): Promise<string> {
    const cwd = this.workspacePathHelper.getRootPath()
    const shellEnv = await shellEnvironmentService.getShellEnv()
    this.log.debug('git command start', { args })

    try {
      const { stdout, stderr } = await execFileAsync('git', args, {
        cwd,
        env: shellEnv,
        maxBuffer: 1024 * 1024,
      })

      // git 有时会把提示写到 stderr 但 exitCode 仍为 0，这里只记录不当成失败。
      if (stderr.trim()) {
        this.log.debug('git command stderr', { args, stderr: stderr.truncate(200) })
      }

      return stdout
    } catch (error) {
      const appError = AppError.from(error)
      const message = appError.message.toLowerCase()
      if (message.includes('not a git repository')) {
        throw new AppError('VALIDATION', '当前工作区不是 Git 仓库', error)
      }

      const output = this.getGitErrorOutput(error)
      throw new AppError(
        'PLATFORM',
        output ? `Git 命令执行失败：${output}` : `Git 命令执行失败：git ${args.join(' ')}`,
        error
      )
    }
  }

  /** 从 execFile 的错误对象里提取 stderr/stdout，作为用户可读的失败原因。 */
  private getGitErrorOutput(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) {
      return null
    }

    const stderr = 'stderr' in error ? String(error.stderr ?? '').trim() : ''
    const stdout = 'stdout' in error ? String(error.stdout ?? '').trim() : ''
    const output = stderr || stdout

    return output ? output.truncate(260) : null
  }
}

export { WorkspaceGitCommandRunner }
