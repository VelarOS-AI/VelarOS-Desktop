import { execFile } from 'child_process'
import { promisify } from 'util'
import type {
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { WorkspaceGitHelper } from './utils/WorkspaceGitHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const execFileAsync = promisify(execFile)

class WorkspaceGitStore {
  private readonly log = Log.tag('WorkspaceGitStore')

  constructor(
    private readonly workspaceGitHelper: WorkspaceGitHelper,
    private readonly workspacePathHelper: WorkspacePathHelper
  ) {}

  async getStatus(): Promise<WorkspaceGitStatusResult> {
    const output = await this.runGit(['status', '--short', '--branch'])
    return this.workspaceGitHelper.createStatusResult(output)
  }

  async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    const status = await this.getStatus()
    return status.entries
  }

  async getDiff(options: WorkspaceGitDiffOptions = {}): Promise<WorkspaceGitDiffResult> {
    const args = ['diff']
    if (options.staged) {
      args.push('--cached')
    }

    if (options.path) {
      const resolvedPath = this.workspacePathHelper.resolveWithinRoot(options.path)
      this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
      args.push('--', this.workspacePathHelper.toRelativePath(resolvedPath))
    }

    const output = await this.runGit(args)
    return this.workspaceGitHelper.createDiffResult(
      output,
      options.staged ?? false,
      options.path,
      options.maxChars
    )
  }

  private async runGit(args: string[]): Promise<string> {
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

      throw new AppError('PLATFORM', `Git 命令执行失败：git ${args.join(' ')}`, error)
    }
  }
}
export { WorkspaceGitStore }
