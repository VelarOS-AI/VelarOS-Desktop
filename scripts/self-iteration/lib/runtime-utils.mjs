import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function toOptional(value) {
  return value ?? undefined
}

function compactUndefinedFields(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined))
}

function readJsonInput(rootDir, filePath) {
  if (!filePath) {
    throw new Error('--file is required.')
  }

  return JSON.parse(readFileSync(resolve(rootDir, filePath), 'utf-8'))
}

function readOptionalJsonInput(rootDir, jsonValue, filePath) {
  if (jsonValue) return JSON.parse(jsonValue)
  if (filePath) return readJsonInput(rootDir, filePath)
  return null
}

function uniqueNonEmptyStrings(values) {
  return [...new Set((values ?? []).filter((value) => typeof value === 'string' && value.trim()))]
}

function objectOrNull(value, label) {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return value
}

export {
  compactUndefinedFields,
  objectOrNull,
  readJsonInput,
  readOptionalJsonInput,
  toOptional,
  uniqueNonEmptyStrings,
}
