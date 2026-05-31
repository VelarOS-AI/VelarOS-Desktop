#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { findProjectRoot, normalizePath } from './common.mjs'
import { buildTestFileCatalog } from './test-catalog.mjs'
import {
  generateTestMeta,
  hasCompleteTestMeta,
  replaceOrInsertMeta,
} from './test-meta-generate.mjs'

const rootDir = findProjectRoot()
const writeMode = process.argv.includes('--write')
const forceMode = process.argv.includes('--force')

function main() {
  const catalog = buildTestFileCatalog(rootDir)
  let updated = 0
  let skipped = 0
  let alreadyOk = 0

  for (const item of catalog.items) {
    const absolutePath = resolve(rootDir, item.path)
    const content = readFileSync(absolutePath, 'utf-8')

    if (hasCompleteTestMeta(content) && !forceMode) {
      alreadyOk++
      continue
    }

    const meta = generateTestMeta(item.path, content)
    const next = replaceOrInsertMeta(content, meta)

    if (next === content) {
      skipped++
      continue
    }

    if (writeMode) {
      writeFileSync(absolutePath, next)
    }

    updated++
    if (!writeMode) {
      console.info(`[dry-run] ${item.path}`)
      console.info(`  title: ${meta.title}`)
      console.info(`  summary: ${meta.summary}`)
    }
  }

  console.info(
    `\n[sync-test-meta] total=${catalog.total} updated=${updated} alreadyOk=${alreadyOk} skipped=${skipped} mode=${writeMode ? 'write' : 'dry-run'}`
  )

  if (!writeMode && updated > 0) {
    console.info('加 --write 写入文件，加 --force 覆盖已有 @test-meta。')
    process.exit(0)
  }
}

main()
