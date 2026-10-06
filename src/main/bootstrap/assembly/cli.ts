import { createLocalShellHost } from '@velaros-ai/velaros/execution/local'

import { CliService } from '../../application/services/CliService'

import { shellEnvironment } from './SharedResources'

/** CLI 共用当前 Platform 的原生参数、解码、超时与进程树回收，应用只持有任务生命周期。 */
export const cliService = new CliService({
  execute: async (request, signal) => {
    const host = createLocalShellHost({
      cwd: request.cwd ?? process.cwd(),
      environment: shellEnvironment,
    })
    try {
      return await host.runCommand(
        request.executable,
        {
          nativeCommand: {
            file: request.executable,
            args: [...(request.args ?? [])],
            env: request.env,
          },
          stdin: request.input,
          timeoutMs:
            Number.isFinite(request.timeoutMs) && request.timeoutMs! > 0
              ? request.timeoutMs
              : 60_000,
          maxOutputChars: request.maxOutputChars ?? 50_000,
          background: false,
        },
        false,
        signal
      )
    } finally {
      await host.dispose()
    }
  },
})
