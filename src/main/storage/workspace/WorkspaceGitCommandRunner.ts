import { execFile } from 'child_process'
import { promisify } from 'util'
import { AppError } from '@shared/error'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const execFileAsync = promisify(execFile)

class WorkspaceGitCommandRunner {
  private readonly log = Log.tag('WorkspaceGitCommandRunner')

  constructor(private readonly workspacePathHelper: WorkspacePathHelper) {}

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
