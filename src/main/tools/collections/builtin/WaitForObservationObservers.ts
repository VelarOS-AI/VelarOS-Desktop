import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import { AppError } from '@velaros/core/error'
import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'

import type { ToolContext } from '../../ToolTypes'

import type { Observation, Observer, WaitTarget } from './WaitForObservation'
import { createBrowserPageObserver } from './WaitForObservationBrowserObservers'
import { observeHttp } from './WaitForObservationNetworkObservers'
import {
  observeBackgroundTask,
  observeCommandRun,
  observePort,
} from './WaitForObservationSystemObservers'
import { errorMessage } from './WaitForObservationUtils'

export function createObserver(target: WaitTarget, ctx: ToolContext, startedAt: number): Observer {
  switch (target.kind) {
    case 'duration':
      return async () => ({
        kind: 'duration',
        matched: true,
        summary: 'Requested duration elapsed.',
        evidence: null,
      })
    case 'background_task':
      return () => observeBackgroundTask(target, ctx)
    case 'command_run':
      return () => observeCommandRun(target, ctx)
    case 'port':
      return () => observePort(target, ctx)
    case 'http':
      return () => observeHttp(target, ctx)
    case 'file':
      return () => observeFile(target, ctx, startedAt)
    case 'browser_page':
      return createBrowserPageObserver(target, ctx)
  }
}

async function observeFile(
  target: Extract<WaitTarget, { kind: 'file' }>,
  ctx: ToolContext,
  startedAt: number
): Promise<Observation> {
  const filePath = resolveObservationFilePath(ctx, target.path)

  try {
    const fileStat = await stat(filePath)
    const baseline = target.sinceMtimeMs ?? startedAt
    const matched = target.expected === 'exists' || fileStat.mtimeMs > baseline

    return {
      kind: 'file',
      matched,
      summary: matched
        ? `File ${target.path} matched ${target.expected}.`
        : `File ${target.path} exists but has not been modified after ${Math.round(baseline)}.`,
      evidence: {
        path: filePath,
        exists: true,
        size: fileStat.size,
        modifiedAt: fileStat.mtimeMs,
      },
    }
  } catch (error) {
    return {
      kind: 'file',
      matched: false,
      summary: `File ${target.path} does not exist yet.`,
      evidence: {
        path: filePath,
        exists: false,
        error: errorMessage(error),
      },
    }
  }
}

function resolveObservationFilePath(ctx: ToolContext, inputPath: string): string {
  if (ctx.hasWorkspaceRoot()) return resolveWorkspaceFilePath(ctx.workspace.getRootPath(), inputPath)

  if (isAbsolute(inputPath)) return resolve(inputPath)

  throw new AppError(
    'VALIDATION',
    'Relative file observation paths require an active workspace root; pass an absolute path for system scratch files.'
  )
}

function resolveWorkspaceFilePath(rootPath: string, inputPath: string): string {
  const filePath = isAbsolute(inputPath) ? resolve(inputPath) : resolve(rootPath, inputPath)
  if (!isPathInsideRoot(rootPath, filePath)) {
    throw new AppError('PERMISSION', `File observation path is outside the workspace: ${inputPath}`)
  }

  return filePath
}
