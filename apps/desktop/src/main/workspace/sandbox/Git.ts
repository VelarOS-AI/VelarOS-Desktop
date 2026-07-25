import { isObject, Log,truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { execa } from 'execa'

import { shellEnvService } from '../../storage/core/ShellEnv'

type WorkspaceSandboxGitRunner = (
  root: string,
  args: string[],
  extraEnv?: Record<string, string>
) => Promise<string>

class WorkspaceSandboxGit {
  public async run(
    root: string,
    args: string[],
    extraEnv?: Record<string, string>
  ): Promise<string> {
    const shellEnv = await shellEnvService.getShellEnv()
    try {
      const { stdout } = await execa('git', args, {
        cwd: root,
        env: { ...shellEnv, ...extraEnv },
        maxBuffer: 64 * 1024 * 1024,
        stripFinalNewline: false,
      })
      return stdout
    } catch (error) {
      const record = isObject(error) ? (error as { stderr?: unknown; stdout?: unknown }) : {}
      const detail = String(record.stderr ?? record.stdout ?? '').trim()
      throw new AppError(
        'PLATFORM',
        detail ? `git ${args[0]} failed: ${truncate(detail, 260)}` : `git ${args[0]} failed`,
        error
      )
    }
  }

  public async tryRun(
    root: string,
    args: string[],
    extraEnv?: Record<string, string>
  ): Promise<Nullable<string>> {
    try {
      return await this.run(root, args, extraEnv)
    } catch (error) {
      Log.tag('WorkspaceSandboxGit').warn('sandbox git command failed', { root, args, error })
      return null
    }
  }
}

function splitGitZeroOutput(output: string): string[] {
  return output.split('\0').map((entry) => entry.trim()).filter(Boolean)
}

export { splitGitZeroOutput, WorkspaceSandboxGit }
export type { WorkspaceSandboxGitRunner }
