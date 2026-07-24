/**
 * 项目文件系统 IPC 装配：handle 纯读两通道，异常降为错误信封。
 *
 * IPC 入参是边界外来数据，在此解析一次（形状不符按无效请求处理），服务内部只见类型。
 */
import { ipcMain } from 'electron'

import type {
  WorkbenchListDirectoryRequest,
  WorkbenchReadFileRequest,
} from '@velaros/core/types'

import { type WorkbenchFsCallResult, WorkbenchFsChannels } from '../../shared/workbenchFs'

import type { WorkbenchProjectFileSystem } from './WorkbenchProjectFileSystem'

export function registerWorkbenchFsIpc(fileSystem: WorkbenchProjectFileSystem): void {
  ipcMain.handle(WorkbenchFsChannels.listDirectory, (_event, request: unknown) =>
    callWithEnvelope(() => {
      const parsed = parseListDirectoryRequest(request)
      if (!parsed) return invalidRequest()

      return fileSystem.listDirectory(parsed)
    })
  )

  ipcMain.handle(WorkbenchFsChannels.readFile, (_event, request: unknown) =>
    callWithEnvelope(() => {
      const parsed = parseReadFileRequest(request)
      if (!parsed) return invalidRequest()

      return fileSystem.readTextFile(parsed)
    })
  )
}

function invalidRequest(): never {
  throw new Error('无效的文件系统请求。')
}

async function callWithEnvelope<TValue>(
  call: () => Promise<TValue>
): Promise<WorkbenchFsCallResult<TValue>> {
  try {
    return { ok: true, value: await call() }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

function parseListDirectoryRequest(input: unknown): Nullable<WorkbenchListDirectoryRequest> {
  if (!isRecord(input) || typeof input['projectRoot'] !== 'string') return null

  return {
    projectRoot: input['projectRoot'],
    ...(typeof input['path'] === 'string' ? { path: input['path'] } : {}),
    ...(typeof input['includeHidden'] === 'boolean'
      ? { includeHidden: input['includeHidden'] }
      : {}),
    ...(typeof input['limit'] === 'number' ? { limit: input['limit'] } : {}),
  }
}

function parseReadFileRequest(input: unknown): Nullable<WorkbenchReadFileRequest> {
  if (
    !isRecord(input) ||
    typeof input['projectRoot'] !== 'string' ||
    typeof input['path'] !== 'string'
  )
    return null

  return {
    projectRoot: input['projectRoot'],
    path: input['path'],
    ...(typeof input['maxChars'] === 'number' ? { maxChars: input['maxChars'] } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
