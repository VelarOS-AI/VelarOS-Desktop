import { resolve } from 'node:path'

import { codeIntelligenceError, isCodeIntelligenceError } from '../errors'

import type { CodeGraphLaunchSpec } from './CodeGraphBinaryResolver'
import { AsyncSemaphore } from './concurrency'
import {
  parseCalleesUsages,
  parseCallersUsages,
  parseCodeGraphFiles,
  parseCodeGraphSearchResults,
  parseCodeGraphStatus,
  parseImpactAffected,
} from './normalize'

interface CodeGraphCliRunResult {
  exitCode: number
  stdout: string
  stderr: string
}

export type CodeGraphCliRunner = (
  launch: CodeGraphLaunchSpec,
  args: string[],
  cwd: string,
  timeoutMs?: number
) => Promise<CodeGraphCliRunResult>

const DEFAULT_TIMEOUT_MS = 300_000
const DEFAULT_MAX_CONCURRENCY = 4

/**
 * CodeGraph CLI 封装：结构化查询/诊断走 --json，生命周期命令只走静默输出。
 * 通过信号量限制并发子进程数，避免一次拉起过多捆绑 Node 进程。
 */
class CodeGraphCli {
  private readonly semaphore: AsyncSemaphore

  constructor(
    private readonly runProcess: CodeGraphCliRunner,
    maxConcurrency = DEFAULT_MAX_CONCURRENCY
  ) {
    this.semaphore = new AsyncSemaphore(maxConcurrency)
  }

  public async init(projectRoot: string, launch: CodeGraphLaunchSpec): Promise<void> {
    await this.run(launch, ['init', '-i'], projectRoot)
  }

  public async index(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    quiet = true
  ): Promise<void> {
    const args = ['index']
    if (quiet) {
      args.push('--quiet')
    }
    try {
      await this.run(launch, args, projectRoot)
    } catch (error) {
      if (
        isCodeIntelligenceError(error) &&
        error.context?.codeIntelligence === 'project-not-initialized'
      ) {
        await this.init(projectRoot, launch)
        return
      }
      throw error
    }
  }

  public async sync(projectRoot: string, launch: CodeGraphLaunchSpec): Promise<void> {
    await this.run(launch, ['sync', '--quiet'], projectRoot)
  }

  public async status(projectRoot: string, launch: CodeGraphLaunchSpec) {
    const result = await this.run(launch, ['status', '--json'], projectRoot)
    return parseCodeGraphStatus(projectRoot, this.parseJson(result.stdout))
  }

  public async query(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    search: string,
    options: { kind?: string; limit?: number } = {}
  ) {
    const args = ['query', search, '-p', projectRoot, '--json']
    if (options.kind) {
      args.push('-k', options.kind)
    }
    if (options.limit) {
      args.push('-l', String(options.limit))
    }
    const result = await this.run(launch, args, projectRoot)
    return parseCodeGraphSearchResults(projectRoot, this.parseJson(result.stdout))
  }

  public async callers(projectRoot: string, launch: CodeGraphLaunchSpec, symbol: string) {
    const result = await this.run(
      launch,
      ['callers', symbol, '-p', projectRoot, '--json'],
      projectRoot
    )
    return parseCallersUsages(projectRoot, this.parseJson(result.stdout))
  }

  public async callees(projectRoot: string, launch: CodeGraphLaunchSpec, symbol: string) {
    const result = await this.run(
      launch,
      ['callees', symbol, '-p', projectRoot, '--json'],
      projectRoot
    )
    return parseCalleesUsages(projectRoot, this.parseJson(result.stdout))
  }

  public async impact(projectRoot: string, launch: CodeGraphLaunchSpec, symbol: string, depth = 2) {
    const result = await this.run(
      launch,
      ['impact', symbol, '-p', projectRoot, '--json', '-d', String(depth)],
      projectRoot
    )
    return parseImpactAffected(projectRoot, this.parseJson(result.stdout))
  }

  public async files(projectRoot: string, launch: CodeGraphLaunchSpec) {
    const result = await this.run(launch, ['files', '-p', projectRoot, '--json'], projectRoot)
    return parseCodeGraphFiles(projectRoot, this.parseJson(result.stdout))
  }

  private async run(
    launch: CodeGraphLaunchSpec,
    args: string[],
    cwd: string,
    timeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<CodeGraphCliRunResult> {
    const result = await this.semaphore.run(() =>
      this.runProcess(launch, args, resolve(cwd), timeoutMs)
    )
    if (result.exitCode !== 0) {
      const message =
        result.stderr.trim() || result.stdout.trim() || `codegraph exited ${result.exitCode}`
      if (message.includes('database is locked')) {
        throw codeIntelligenceError('lock-unavailable', message)
      }
      if (message.includes('not initialized')) {
        throw codeIntelligenceError('project-not-initialized', message)
      }
      throw codeIntelligenceError('backend-failure', message)
    }
    return result
  }

  private parseJson(stdout: string): unknown {
    const trimmed = stdout.trim()
    if (!trimmed) return null
    try {
      return JSON.parse(trimmed) as unknown
    } catch (error) {
      throw codeIntelligenceError('backend-failure', 'CodeGraph JSON 输出解析失败', error)
    }
  }
}

export { CodeGraphCli }
