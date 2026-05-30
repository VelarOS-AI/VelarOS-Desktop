import type { IncomingMessage, ServerResponse } from 'node:http'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'

const MaxJsonBodyBytes = 1024 * 1024
const log = logRuntime.tag('SelfIterationAppTaskServerRequest')

function jsonResponse(response: ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(`${JSON.stringifyPretty(body)}\n`)
}

function statusCodeForError(error: AppError): number {
  switch (error.code) {
    case 'VALIDATION':
      return 400
    case 'NOT_FOUND':
      return 404
    default:
      return 500
  }
}

function methodNotAllowed(response: ServerResponse, allowedMethods: string[]): void {
  response.writeHead(405, {
    allow: allowedMethods.join(', '),
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(
    `${JSON.stringifyPretty({
        ok: false,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: `Expected ${allowedMethods.join(' or ')}.`,
        },
      })}\n`
  )
}

function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0
    const chunks: Buffer[] = []

    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MaxJsonBodyBytes) {
        rejectBody(new AppError('VALIDATION', 'JSON body exceeds 1 MiB.'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })

    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim()
        const value = raw ? JSON.parse(raw) : {}
        if (!isPlainObject(value)) {
          rejectBody(new AppError('VALIDATION', 'JSON request body must be an object.'))
          return
        }
        resolveBody(value)
      } catch (error) {
        log.warn('invalid self-iteration app gateway JSON request body', {
          error: AppError.getMessage(error),
        })
        rejectBody(new AppError('VALIDATION', 'Invalid JSON request body.', error))
      }
    })

    request.on('error', rejectBody)
  })
}

function requireQueryString(url: URL, key: string): string {
  const value = url.searchParams.get(key)?.trim()
  if (!value) {
    throw new AppError('VALIDATION', `Query parameter "${key}" is required.`)
  }
  return value
}

function optionalQueryInteger(url: URL, key: string, minimum: number): Nullable<number> {
  const raw = optionalStringValue(url.searchParams.get(key), key)
  if (!raw) return null

  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum) {
    throw new AppError('VALIDATION', `Query parameter "${key}" must be an integer >= ${minimum}.`)
  }
  return value
}

function requireStringValue(value: unknown, field: string): string {
  if (!isString(value) || value.trim().isEmpty) {
    throw new AppError('VALIDATION', `${field} must be a non-empty string.`)
  }
  return value.trim()
}

function optionalStringValue(value: unknown, field: string): Nullable<string> {
  if (!isPresent(value)) return null
  if (!isString(value)) {
    throw new AppError('VALIDATION', `${field} must be a string when provided.`)
  }
  const trimmed = value.trim()
  return trimmed.isEmpty ? null : trimmed
}

function optionalBooleanValue(value: unknown, field: string): Nullable<boolean> {
  if (!isPresent(value)) return null
  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `${field} must be a boolean when provided.`)
  }
  return value
}

function requireBooleanValue(value: unknown, field: string): boolean {
  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `${field} must be a boolean.`)
  }
  return value
}

function optionalNumberValue(value: unknown, field: string): Nullable<number> {
  if (!isPresent(value)) return null
  if (!isFiniteNumber(value)) {
    throw new AppError('VALIDATION', `${field} must be a finite number when provided.`)
  }
  return value
}

function requireNumberValue(value: unknown, field: string): number {
  if (!isFiniteNumber(value)) {
    throw new AppError('VALIDATION', `${field} must be a finite number.`)
  }
  return value
}

function requirePlainObjectValue(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new AppError('VALIDATION', `${field} must be an object.`)
  }
  return value
}

function optionalPlainObjectValue(
  value: unknown,
  field: string
): Nullable<Record<string, unknown>> {
  if (!isPresent(value)) return null
  return requirePlainObjectValue(value, field)
}

function optionalTypedPlainObjectValue<T>(value: unknown, field: string): Nullable<T> {
  const objectValue = optionalPlainObjectValue(value, field)
  return objectValue as Nullable<T>
}

function parseJsonObjectStringValue(value: string, field: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value)
    if (!isPlainObject(parsed)) {
      throw new AppError('VALIDATION', `${field} JSON string must decode to an object.`)
    }
    return parsed
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('VALIDATION', `${field} must be an object or a JSON object string.`, error)
  }
}

function optionalJsonObjectValue(
  value: unknown,
  field: string
): Nullable<Record<string, unknown>> {
  if (!isPresent(value)) return null
  if (isString(value)) {
    const trimmed = value.trim()
    return trimmed.isEmpty ? null : parseJsonObjectStringValue(trimmed, field)
  }
  return requirePlainObjectValue(value, field)
}

function optionalStringArrayValue(value: unknown, field: string): string[] {
  if (!isPresent(value)) return []
  if (!isArray(value)) {
    throw new AppError('VALIDATION', `${field} must be an array when provided.`)
  }
  return value.map((item, index) => requireStringValue(item, `${field}[${index}]`))
}

function requireStringEnumValue<T extends string>(
  value: unknown,
  field: string,
  allowedValues: readonly T[]
): T {
  const text = requireStringValue(value, field)
  const matched = allowedValues.find((allowed) => allowed === text)
  if (!matched) {
    throw new AppError('VALIDATION', `${field} must be one of ${allowedValues.join(', ')}.`)
  }
  return matched
}

function optionalStringEnumValue<T extends string>(
  value: unknown,
  field: string,
  allowedValues: readonly T[]
): Nullable<T> {
  if (!isPresent(value)) return null
  return requireStringEnumValue(value, field, allowedValues)
}

function notFoundAppError(error: unknown): Nullable<AppError> {
  const appError = AppError.from(error)
  return appError.code === 'NOT_FOUND' ? appError : null
}

export {
  jsonResponse,
  methodNotAllowed,
  notFoundAppError,
  optionalBooleanValue,
  optionalJsonObjectValue,
  optionalNumberValue,
  optionalPlainObjectValue,
  optionalQueryInteger,
  optionalStringArrayValue,
  optionalStringEnumValue,
  optionalStringValue,
  optionalTypedPlainObjectValue,
  readJsonBody,
  requireBooleanValue,
  requireNumberValue,
  requirePlainObjectValue,
  requireQueryString,
  requireStringEnumValue,
  requireStringValue,
  statusCodeForError,
}
