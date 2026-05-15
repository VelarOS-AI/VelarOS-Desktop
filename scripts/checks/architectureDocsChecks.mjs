import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

import {
  collectFiles,
  isLocalAbsoluteMarkdownLink,
  normalizePathSeparators,
} from './architectureFileUtils.mjs'
import { DOCS_DIR, MARKDOWN_EXTENSIONS } from './architecturePaths.mjs'

function checkDocs(_context, report) {
  const fileNameSection = report.section('Docs filenames')
  const linkSection = report.section('Docs links')
  const indexSection = report.section('Module docs index')
  const markdownFiles = collectFiles(DOCS_DIR, MARKDOWN_EXTENSIONS)

  for (const file of markdownFiles) {
    const relativePath = normalizePathSeparators(file).slice(
      normalizePathSeparators(DOCS_DIR).length + 1
    )
    const pathSegments = relativePath.split('/')
    const hasUppercaseSegment = pathSegments.some((segment) => segment !== segment.toLowerCase())

    if (hasUppercaseSegment) {
      fileNameSection.add(`${file}: docs paths must be lowercase.`)
    }

    const source = readFileSync(file, 'utf-8')
    const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g

    for (const match of source.matchAll(linkPattern)) {
      const rawTarget = match[1].trim()
      const targetPath = rawTarget.split('#')[0]

      if (
        !targetPath ||
        targetPath.startsWith('http://') ||
        targetPath.startsWith('https://') ||
        targetPath.startsWith('mailto:')
      ) {
        continue
      }

      if (isLocalAbsoluteMarkdownLink(targetPath)) {
        linkSection.add(
          `${file} -> ${rawTarget}: use a repository-relative link, not a machine-local absolute path.`
        )
        continue
      }

      const resolvedTarget = resolve(dirname(file), targetPath)
      if (!existsSync(resolvedTarget)) {
        linkSection.add(`${file} -> ${rawTarget}`)
      }
    }
  }

  const moduleDocsDir = resolve(DOCS_DIR, 'modules')
  const moduleIndexPath = resolve(moduleDocsDir, 'readme.md')
  const moduleIndexSource = readFileSync(moduleIndexPath, 'utf-8')
  const moduleDocFiles = collectFiles(moduleDocsDir, MARKDOWN_EXTENSIONS)
    .filter((file) => file !== moduleIndexPath)
    .map((file) => basename(file))

  for (const moduleFileName of moduleDocFiles) {
    if (!moduleIndexSource.includes(`./${moduleFileName}`)) {
      indexSection.add(`docs/modules/readme.md does not link to ${moduleFileName}`)
    }
  }
}

export { checkDocs }
