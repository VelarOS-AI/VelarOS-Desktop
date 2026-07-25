import { isObject, isPresent,isString } from '@velaros-ai/core'
import type { WorkspaceProjectInfo } from '@velaros-ai/core/types'
import type { WorkspaceKernel } from '@velaros-ai/workspace'

interface WorkspaceProjectMetadataLogger {
  debug(message: string, payload?: unknown): void
}

const loggedPackageJsonFailures = new Set<string>()

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (isString(error)) return error
  if (error && isObject(error)) {
    const message = (error as { message?: unknown }).message
    return isString(message) ? message : String(message)
  }
  return String(error)
}

function logPackageJsonParseFailureOnce(
  log: WorkspaceProjectMetadataLogger,
  rootPath: string,
  error: unknown
): void {
  const errorMessage = getErrorMessage(error)
  const key = `${rootPath}:${errorMessage}`
  if (loggedPackageJsonFailures.has(key)) return

  loggedPackageJsonFailures.add(key)
  log.debug('工作区 package.json 无法解析，项目元数据已降级', {
    rootPath,
    error: errorMessage,
  })
}

function isRecord(value: unknown): value is Record<string, any> {
  return isObject(value) && isPresent(value)
}

function parseWorkspacePackageJson(
  content: string,
  rootPath: string,
  log: WorkspaceProjectMetadataLogger
): Nullable<Record<string, any>> {
  try {
    const parsed = JSON.parse(content || '{}') as unknown
    return isRecord(parsed) ? parsed : {}
  } catch (error) {
    // arch-guard:silent-catch-ok 解析失败已经 logPackageJsonParseFailureOnce 去重记日志
    logPackageJsonParseFailureOnce(log, rootPath, error)
    return null
  }
}

async function readWorkspacePackageJson(
  kernel: WorkspaceKernel,
  rootPath: string,
  log: WorkspaceProjectMetadataLogger
): Promise<Nullable<Record<string, any>>> {
  try {
    const result = await kernel.read({ path: 'package.json' })
    return parseWorkspacePackageJson(result.content ?? '{}', rootPath, log)
  } catch {
    // arch-guard:silent-catch-ok package.json 缺席/不可读按无元数据处理，null 是探测结果
    return null
  }
}

function createUnknownWorkspaceProjectInfo(): WorkspaceProjectInfo {
  return {
    name: null,
    version: null,
    packageManager: null,
    framework: null,
    language: 'unknown',
    scripts: [],
    hasTests: false,
    hasBuild: false,
    hasLint: false,
    hasTypeCheck: false,
  }
}

export {
  createUnknownWorkspaceProjectInfo,
  readWorkspacePackageJson,
}
