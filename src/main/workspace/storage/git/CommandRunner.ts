import { homedir } from 'node:os'
import { join } from 'node:path'

import { execa } from 'execa'

import { isObject,isPresent, Log, truncate } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { WorkspaceGitRemoteActionOptions } from '@velaros/core/types'

import { shellEnvService } from '../../../storage/core/ShellEnv'
import type { WorkspacePaths } from '../../Paths'

function normalizeGitPrivateKeyPath(privateKeyPath: LooseOptional<string>): string {
  const trimmed = privateKeyPath?.trim() ?? ''
  if (!trimmed) return ''

  if (trimmed === '~') return homedir()

  if (trimmed.startsWith('~/')) return join(homedir(), trimmed.slice(2))

  return trimmed
}

function quoteShellArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function resolveGitSshCommand(options: WorkspaceGitRemoteActionOptions = {}): string {
  const privateKeyPath = options.privateKeyPath?.trim()
    ? options.privateKeyPath
    : options.sshKeyPath
  const normalizedPrivateKeyPath = normalizeGitPrivateKeyPath(privateKeyPath)
  if (!normalizedPrivateKeyPath) return ''

  return `ssh -i ${quoteShellArg(normalizedPrivateKeyPath)} -o IdentitiesOnly=yes`
}

export function applyGitHubTokenAuthEnv(
  env: NodeJS.ProcessEnv,
  options: WorkspaceGitRemoteActionOptions = {}
): NodeJS.ProcessEnv {
  const githubToken = options.githubToken?.trim() ?? ''
  if (!githubToken) return env

  const baseIndex = Number.isFinite(Number(env.GIT_CONFIG_COUNT))
    ? Number(env.GIT_CONFIG_COUNT)
    : 0
  const encodedToken = encodeURIComponent(githubToken)

  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: String(baseIndex + 1),
    [`GIT_CONFIG_KEY_${baseIndex}`]: `url.https://x-access-token:${encodedToken}@github.com/.insteadOf`,
    [`GIT_CONFIG_VALUE_${baseIndex}`]: 'https://github.com/',
  }
}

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
  public async runGit(
    args: string[],
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<string> {
    const cwd = this.workspacePaths.getRootPath()
    const shellEnv = await shellEnvService.getShellEnv()
    const env = this.applyGitRemoteAuth(shellEnv, options)
    this.log.trace('git command start', { args })

    try {
      const { stdout, stderr } = await execa('git', args, {
        cwd,
        env,
        maxBuffer: 1024 * 1024,
      })

      // git 有时会把提示写到 stderr 但 exitCode 仍为 0，这里只记录不当成失败。
      if (stderr.trim()) {
        this.log.debug('git command stderr', { args, stderr: truncate(stderr, 200) })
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
  private getGitErrorOutput(error: any): Nullable<string> {
    if (!isPresent(error) || !isObject(error)) return null

    const record = error as { stderr?: unknown; stdout?: unknown }
    const stderr = String(record.stderr ?? '').trim()
    const stdout = String(record.stdout ?? '').trim()
    const output = stderr || stdout

    return output ? truncate(output, 260) : null
  }

  private applyGitRemoteAuth(
    env: NodeJS.ProcessEnv,
    options: WorkspaceGitRemoteActionOptions
  ): NodeJS.ProcessEnv {
    const envWithToken = applyGitHubTokenAuthEnv(env, options)
    const generatedSshAuthCommand = resolveGitSshCommand(options)
    if (!generatedSshAuthCommand) return envWithToken

    return {
      ...envWithToken,
      GIT_SSH_COMMAND: generatedSshAuthCommand,
    }
  }
}

export { GitCommandRunner, GitCommandRunner as WorkspaceGitCommandRunner }
