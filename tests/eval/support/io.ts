import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { EvalInfraError } from './errors'
import type { EvalCassette, EvalManifest } from './types'

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new EvalInfraError(`读取/解析 JSON 失败：${path} - ${String(error)}`)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 加载并校验 eval 清单。 */
export function loadManifest(path: string): EvalManifest {
  const raw = readJson(path)
  if (!isRecord(raw) || typeof raw.name !== 'string' || !isRecord(raw.budget) || !Array.isArray(raw.cases)) {
    throw new EvalInfraError(`eval 清单结构非法：${path}`)
  }

  const budget = raw.budget
  const requiredBudgetKeys = [
    'maxCases',
    'maxOutputTokensPerCase',
    'maxTotalTokens',
    'maxWallClockMs',
    'maxConcurrency',
  ] as const
  for (const key of requiredBudgetKeys) {
    if (typeof budget[key] !== 'number' || !Number.isFinite(budget[key])) {
      throw new EvalInfraError(`eval 清单 budget.${key} 必须是有限数字：${path}`)
    }
  }

  return raw as unknown as EvalManifest
}

/** 加载 cassette（录制的确定性响应）。 */
export function loadCassette(path: string): EvalCassette {
  const raw = readJson(path)
  if (!isRecord(raw)) {
    throw new EvalInfraError(`cassette 结构非法：${path}`)
  }
  return raw as EvalCassette
}

/** 写入 cassette（real 录制后供 mock 回放）。 */
export function writeCassette(path: string, cassette: EvalCassette): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(cassette, null, 2)}\n`)
}
