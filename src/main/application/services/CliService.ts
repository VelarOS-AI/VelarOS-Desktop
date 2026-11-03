import { AppError } from '@velaros-ai/velaros/core/error'
import type { ShellCommandResult } from '@velaros-ai/velaros/execution'

import type { CliCommandRequest, CliCommandResult, CliRunner } from '../../domain/types/CliTypes'

/** 原生命令执行由启动层绑定当前 Platform，服务持有任务和中断回执。 */
export interface CliServiceOptions {
  execute(request: CliCommandRequest, signal: AbortSignal): Promise<ShellCommandResult>
}

/** 应用拥有的短命令执行期；隐藏窗口不释放，退出登录中断，退出应用关闭。 */
export interface CliServiceApi {
  run: CliRunner
  interrupt(): Promise<void>
  dispose(): Promise<void>
}

export class CliService implements CliServiceApi {
  private readonly running = new Set<{
    controller: AbortController
    completion: Promise<CliCommandResult>
  }>()
  private interrupting?: Promise<void>
  private closing?: Promise<void>

  constructor(private readonly options: CliServiceOptions) {}

  public run(request: CliCommandRequest): Promise<CliCommandResult> {
    if (this.closing || this.interrupting)
      return Promise.reject(new AppError('UNAVAILABLE', 'CLI execution is stopping.'))
    const controller = new AbortController()
    const signal = request.signal
      ? AbortSignal.any([controller.signal, request.signal])
      : controller.signal
    const input = {
      ...request,
      args: [...(request.args ?? [])],
      env: request.env && { ...request.env },
    }
    const completion = Promise.resolve()
      .then(async () => {
        signal.throwIfAborted()
        const result = await this.options.execute(input, signal)
        return {
          ...result,
          targetId: input.targetId,
          executable: input.executable,
          args: input.args,
        }
      })
      .finally(() => this.running.delete(entry))
    const entry = { controller, completion }
    this.running.add(entry)
    return completion
  }

  public interrupt(): Promise<void> {
    if (this.interrupting) return this.interrupting
    const receipt = Promise.withResolvers<void>()
    this.interrupting = receipt.promise
    const running = [...this.running]
    for (const entry of running) entry.controller.abort()
    void Promise.allSettled(running.map((entry) => entry.completion)).then(() => {
      this.interrupting = undefined
      receipt.resolve()
    })
    return receipt.promise
  }

  public dispose(): Promise<void> {
    if (this.closing) return this.closing
    const receipt = Promise.withResolvers<void>()
    this.closing = receipt.promise
    void this.interrupt().then(receipt.resolve, receipt.reject)
    return receipt.promise
  }
}
