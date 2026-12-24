#!/usr/bin/env node
// 用途：保留现有构建入口，核对启动文件并报告体积。代码大小不阻断构建。
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { reportBundleSizes } from '@velaros-ai/host-build/bundleSizes'
import { GeneratedDirectories } from '../generatedPaths.mjs'

export function checkBundleBudgets(root = process.cwd()) {
  return reportBundleSizes(resolve(root, GeneratedDirectories.electron), 'index.mjs')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkBundleBudgets().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
