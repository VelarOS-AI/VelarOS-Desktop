import { spawn } from 'node:child_process'

import { DefaultCodeIntelligenceConfig } from '@velaros/core/types'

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
    let settled = false

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            if (!settled) {
              settled = true
              child.kill('SIGTERM')
              reject(new AppError('TIMEOUT', `CodeGraph CLI 超时（${timeoutMs}ms）`))
            }
          }, timeoutMs)
        : null

    child.stdout.on('data', (chunk) => stdoutChunks.push(Buffer.from(chunk)))
    child.stderr.on('data', (chunk) => stderrChunks.push(Buffer.from(chunk)))

    child.on('error', (error) => {
      if (!settled) {
        settled = true
        if (timer) clearTimeout(timer)
        reject(error)
      }
    })

    child.on('close', (exitCode) => {
      if (settled) {
        return
      }
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise({
        exitCode: exitCode ?? 1,
        stdout: Buffer.concat(stdoutChunks).toString('utf-8'),
        stderr: Buffer.concat(stderrChunks).toString('utf-8'),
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
