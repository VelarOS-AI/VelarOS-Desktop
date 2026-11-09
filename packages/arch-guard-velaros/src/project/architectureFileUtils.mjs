// 项目检查共用的文件与路径工具。
import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

function collectFiles(dir, allowedExtensions) {
  const entries = readdirSync(dir)
  const files = []

  for (const entry of entries) {
    const fullPath = resolve(dir, entry)
    const stats = statSync(fullPath)

    if (stats.isDirectory()) {
      files.push(...collectFiles(fullPath, allowedExtensions))
      continue
    }

    if (allowedExtensions.has(extname(fullPath))) {
      files.push(fullPath)
    }
  }

  return files
}

function collectFilesIfExists(dir, allowedExtensions) {
  return existsSync(dir) ? collectFiles(dir, allowedExtensions) : []
}

function normalizePathSeparators(filePath) {
  return filePath.split(sep).join('/')
}

function isInsideDirectory(filePath, directoryPath) {
  const normalizedFile = normalizePathSeparators(filePath)
  const normalizedDirectory = normalizePathSeparators(directoryPath)
  return (
    normalizedFile === normalizedDirectory || normalizedFile.startsWith(`${normalizedDirectory}/`)
  )
}

function stripCodeComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

export { collectFilesIfExists, isInsideDirectory, normalizePathSeparators, stripCodeComments }
