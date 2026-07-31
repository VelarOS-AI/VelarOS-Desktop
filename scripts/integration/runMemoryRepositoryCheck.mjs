#!/usr/bin/env node
// 用途：按显式路径运行 Platform 仓（记忆域所在单仓）自持门禁，不把跨仓检查混入 Desktop 默认门禁。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function readRepositoryArgument(arguments_) {
  const repositoryIndex = arguments_.indexOf('--repository')
  if (repositoryIndex < 0) return process.env.VELAROS_MEMORY_REPOSITORY ?? null

  const repository = arguments_[repositoryIndex + 1]
  if (!repository || repository.startsWith('--')) {
    throw new Error('--repository requires a directory path.')
  }
  if (arguments_.length !== 2) {
    throw new Error('Only --repository <path> is supported.')
  }
  return repository
}

function resolveMemoryRepository(arguments_) {
  const configuredRepository = readRepositoryArgument(arguments_)
  if (!configuredRepository) {
    throw new Error(
      'Set VELAROS_MEMORY_REPOSITORY or pass --repository <path> for this optional cross-repository check.'
    )
  }

  const repository = resolve(configuredRepository)
  const manifestPath = resolve(repository, 'package.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`Platform repository manifest is missing: ${manifestPath}`)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.name !== 'velaros-platform' || !manifest.scripts?.check) {
    throw new Error(`${manifestPath} is not a VelarOS-Platform repository with a check script.`)
  }
  return repository
}

const repository = resolveMemoryRepository(process.argv.slice(2))
const result = spawnSync('bun', ['run', 'check'], {
  cwd: repository,
  env: process.env,
  stdio: 'inherit',
})
if (result.status !== 0) {
  const outcome = result.signal ? `signal ${result.signal}` : `exit code ${String(result.status)}`
  throw new Error(`VelarOS-Platform check failed with ${outcome}.`)
}
