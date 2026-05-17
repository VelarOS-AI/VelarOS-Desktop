import { basename, extname, isAbsolute } from 'node:path'

import {
  MaxReferencedArtifacts,
  MaxReferencedLogs,
} from './Limits'

const InternalCommandLogPrefixes = [
  'vela-command-',
  'vela-bg-',
  'vela-system-command-',
  'vela-system-bg-',
]

interface ReferencedLogPath {
  path: string
  source: string
}

interface ReferencedArtifactPath {
  path: string
  source: string
}

interface LogReadSnippet {
  path: string
  source: string
  content: LooseOptional<string>
  size: LooseOptional<number>
  truncated: boolean
  warning: LooseOptional<string>
}

interface ArtifactManifestSnippet {
  path: string
  source: string
  filename: string
  type: string
  size: LooseOptional<number>
  preview: LooseOptional<string>
  warning: LooseOptional<string>
}

function asRecord(value: unknown): LooseOptional<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function maybeParseJson(value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null
  }

  try {
    return JSON.parse(trimmed)
  } catch (error) {
    Log.tag('ContextRetrievalReferences').debug('failed to parse context retrieval reference json', {
      error,
    })
    return null
  }
}

function isInternalCommandLogPath(path: string): boolean {
  if (!isAbsolute(path)) {
    return false
  }

  const fileName = basename(path)
  return InternalCommandLogPrefixes.some((prefix) => fileName.startsWith(prefix))
    && fileName.endsWith('.log')
}

function isInternalArtifactPath(path: string): boolean {
  if (!isAbsolute(path)) {
    return false
  }

  return path.replaceAll('\\', '/').includes('/.velaros/artifacts/')
}

function collectLogPathsFromValue(
  value: unknown,
  source: string,
  paths: ReferencedLogPath[] = []
): ReferencedLogPath[] {
  if (paths.length >= MaxReferencedLogs) {
    return paths
  }

  if (typeof value === 'string') {
    const parsed = maybeParseJson(value)
    if (parsed !== null) {
      collectLogPathsFromValue(parsed, source, paths)
      return paths
    }

    for (const match of value.matchAll(/"logPath"\s*:\s*"([^"]+)"/g)) {
      const path = match[1]
      if (path && isInternalCommandLogPath(path)) {
        paths.push({ path, source })
      }
      if (paths.length >= MaxReferencedLogs) {
        break
      }
    }
    return paths
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectLogPathsFromValue(item, source, paths)
      if (paths.length >= MaxReferencedLogs) {
        break
      }
    }
    return paths
  }

  const record = asRecord(value)
  if (!record) {
    return paths
  }

  for (const [key, nestedValue] of Object.entries(record)) {
    if (key === 'logPath' && typeof nestedValue === 'string' && isInternalCommandLogPath(nestedValue)) {
      paths.push({ path: nestedValue, source: `${source}.${key}` })
      if (paths.length >= MaxReferencedLogs) {
        break
      }
      continue
    }

    collectLogPathsFromValue(nestedValue, `${source}.${key}`, paths)
    if (paths.length >= MaxReferencedLogs) {
      break
    }
  }

  return paths
}

function collectReferencedLogPaths(serializedResult: string, displayResult: unknown): ReferencedLogPath[] {
  const seen = new Set<string>()
  return [
    ...collectLogPathsFromValue(serializedResult, 'serializedResult'),
    ...collectLogPathsFromValue(displayResult, 'displayResult'),
  ].filter((entry) => {
    if (seen.has(entry.path)) {
      return false
    }
    seen.add(entry.path)
    return true
  })
}

function collectArtifactPathsFromValue(
  value: unknown,
  source: string,
  paths: ReferencedArtifactPath[] = []
): ReferencedArtifactPath[] {
  if (paths.length >= MaxReferencedArtifacts) {
    return paths
  }

  if (typeof value === 'string') {
    const parsed = maybeParseJson(value)
    if (parsed !== null) {
      collectArtifactPathsFromValue(parsed, source, paths)
      return paths
    }

    if (isInternalArtifactPath(value)) {
      paths.push({ path: value, source })
    }
    return paths
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectArtifactPathsFromValue(item, source, paths)
      if (paths.length >= MaxReferencedArtifacts) {
        break
      }
    }
    return paths
  }

  const record = asRecord(value)
  if (!record) {
    return paths
  }

  for (const [key, nestedValue] of Object.entries(record)) {
    if (
      (key === 'path' || key === 'artifactPath') &&
      typeof nestedValue === 'string' &&
      isInternalArtifactPath(nestedValue)
    ) {
      paths.push({ path: nestedValue, source: `${source}.${key}` })
      if (paths.length >= MaxReferencedArtifacts) {
        break
      }
      continue
    }

    collectArtifactPathsFromValue(nestedValue, `${source}.${key}`, paths)
    if (paths.length >= MaxReferencedArtifacts) {
      break
    }
  }

  return paths
}

function collectReferencedArtifactPaths(
  serializedResult: string,
  displayResult: unknown
): ReferencedArtifactPath[] {
  const seen = new Set<string>()
  return [
    ...collectArtifactPathsFromValue(serializedResult, 'serializedResult'),
    ...collectArtifactPathsFromValue(displayResult, 'displayResult'),
  ].filter((entry) => {
    if (seen.has(entry.path)) {
      return false
    }
    seen.add(entry.path)
    return true
  })
}

function isTextArtifactPath(path: string): boolean {
  return [
    '.csv',
    '.html',
    '.json',
    '.log',
    '.md',
    '.svg',
    '.text',
    '.txt',
    '.xml',
    '.yaml',
    '.yml',
  ].includes(extname(path).toLowerCase())
}

function inferArtifactType(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const marker = '/.velaros/artifacts/'
  const markerIndex = normalized.indexOf(marker)
  if (markerIndex < 0) {
    return extname(path).replace(/^\./, '') || 'unknown'
  }

  const tail = normalized.slice(markerIndex + marker.length)
  return tail.split('/')[0] || extname(path).replace(/^\./, '') || 'unknown'
}

export {
  type ArtifactManifestSnippet,
  collectReferencedArtifactPaths,
  collectReferencedLogPaths,
  inferArtifactType,
  isInternalArtifactPath,
  isInternalCommandLogPath,
  isTextArtifactPath,
  type LogReadSnippet,
  type ReferencedArtifactPath,
  type ReferencedLogPath,
}
