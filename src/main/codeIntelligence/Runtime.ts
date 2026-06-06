import { spawn } from 'node:child_process'

import { DefaultCodeIntelligenceConfig } from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'

import { CodeGraphCli, type CodeGraphCliRunner } from './codegraph/CodeGraphCli'
import { codeGraphMcpSessionRegistry } from './codegraph/CodeGraphMcpSession'
import { CodeGraphProvider } from './codegraph/CodeGraphProvider'
import { CodeIntelligenceService } from './Service'

const codeGraphCliRunner: CodeGraphCliRunner = (launch, args, cwd, timeoutMs = 300_000) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(launch.command, [...launch.args, ...args], {
      cwd,
      env: launch.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const timers = new TimerScope({ name: 'CodeGraphCliRunner' })
    let settled = false

    const settle = (finish: () => void): void => {
      if (settled) return

      settled = true
      timers.dispose()
      finish()
    }

    if (timeoutMs > 0) {
      timers.after(
        timeoutMs,
        () => {
          settle(() => {
            child.kill('SIGTERM')
            reject(new AppError('TIMEOUT', `CodeGraph CLI 超时（${timeoutMs}ms）`))
          })
        },
        { label: 'codegraph-cli-timeout', unref: true }
      )
    }

    child.stdout.on('data', (chunk) => stdoutChunks.push(Buffer.from(chunk)))
    child.stderr.on('data', (chunk) => stderrChunks.push(Buffer.from(chunk)))

    child.on('error', (error) => {
      settle(() => reject(error))
    })

    child.on('close', (exitCode) => {
      settle(() => {
        resolvePromise({
          exitCode: exitCode ?? 1,
          stdout: Buffer.concat(stdoutChunks).toString('utf-8'),
          stderr: Buffer.concat(stderrChunks).toString('utf-8'),
        })
      })
    })
  })

function createCodeIntelligenceService(): CodeIntelligenceService {
  const config = DefaultCodeIntelligenceConfig
  const cli = new CodeGraphCli(codeGraphCliRunner)
  return new CodeIntelligenceService(() => new CodeGraphProvider(cli, config), config)
}

const codeIntelligenceService = createCodeIntelligenceService()

async function disposeCodeIntelligenceRuntime(): Promise<void> {
  await codeGraphMcpSessionRegistry.closeAll()
  await codeIntelligenceService.closeAll()
}

export { codeIntelligenceService, disposeCodeIntelligenceRuntime }
