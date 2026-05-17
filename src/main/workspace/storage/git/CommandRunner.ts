import { execa } from 'execa'

import { AppError } from '@shared/error'

import { shellEnvService } from '../../../storage/core/ShellEnv'
import type { WorkspacePaths } from '../Paths'

/**
 * 低层 Git 命令执行器。
 *
 * 所有 Git 子命令都通过参数数组形式执行（而非拼接 shell 字符串），减少注入风险，
 * 并确保工作目录固定在工作区根目录。命令库在非零退出、超时或信号中断时会抛出结构化错误，
 * 错误对象自带输出、退出码和信号字段，省去手写异步包装后再摸字段的胶水代码。
 */
class GitCommandRunner {
  private readonly log = Log.tag('GitCommandRunner')

  constructor(private readonly workspacePaths: WorkspacePaths) {}

  /** 在工作区根目录运行 git，并把常见错误翻译成更适合上层展示的 AppError。 */
  public async runGit(args: string[]): Promise<string> {
    const cwd = this.workspacePaths.getRootPath()
    const shellEnv = await shellEnvService.getShellEnv()
    this.log.debug('git command start', { args })

    try {
      const { stdout, stderr } = await execa('git', args, {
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

  /** 从 execa 的错误对象里提取 stderr/stdout，作为用户可读的失败原因。 */
  private getGitErrorOutput(error: unknown): Nullable<string> {
    if (typeof error !== 'object' || error == null) {
      return null
    }

    const stderr = 'stderr' in error ? String(error.stderr ?? '').trim() : ''
    const stdout = 'stdout' in error ? String(error.stdout ?? '').trim() : ''
    const output = stderr || stdout

    return output ? output.truncate(260) : null
  }
}

export { GitCommandRunner, GitCommandRunner as WorkspaceGitCommandRunner }
