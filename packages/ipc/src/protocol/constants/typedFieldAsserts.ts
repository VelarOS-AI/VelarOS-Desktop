import { isPresent, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { ReasoningLevel, ThinkingDepth } from '../types/team'

interface TypedEnumAsserts<T extends string> {
  values: readonly T[]
  is: (value: unknown) => value is T
  assert: (value: unknown, field?: string) => T
  parseOptional: (value: unknown, field?: string) => T | undefined
  resolve: (value: unknown, fallback: T, field?: string) => T
}

function createTypedEnumAsserts<const T extends string>(
  values: readonly T[],
  defaultFieldName: string
): TypedEnumAsserts<T> {
  const allowed = new Set<string>(values)

  function is(value: unknown): value is T {
    return isString(value) && allowed.has(value)
  }

  function assert(value: unknown, field = defaultFieldName): T {
    if (is(value)) return value

    throw new AppError('VALIDATION', `无效的 ${field}：${String(value)}`)
  }

  function parseOptional(value: unknown, field = defaultFieldName): T | undefined {
    if (!isPresent(value)) return undefined

    return assert(value, field)
  }

  function resolve(value: unknown, fallback: T, field = defaultFieldName): T {
    return parseOptional(value, field) ?? fallback
  }

  return { values, is, assert, parseOptional, resolve }
}

const ThinkingDepthValues = ['fast', 'balanced', 'deep'] as const satisfies readonly ThinkingDepth[]
const thinkingDepthField = createTypedEnumAsserts(ThinkingDepthValues, 'thinkingDepth')

const ReasoningLevelValues = ['off', 'low', 'medium', 'high', 'ultra'] as const satisfies readonly ReasoningLevel[]

const {
  is: isThinkingDepth,
  assert: assertThinkingDepth,
  parseOptional: parseOptionalThinkingDepth,
  resolve: resolveThinkingDepth,
} = thinkingDepthField

export {
  assertThinkingDepth,
  createTypedEnumAsserts,
  isThinkingDepth,
  parseOptionalThinkingDepth,
  ReasoningLevelValues,
  resolveThinkingDepth,
  ThinkingDepthValues,
}

export type { TypedEnumAsserts }
