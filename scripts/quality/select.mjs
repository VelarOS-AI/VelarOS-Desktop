import { resolve } from 'node:path'

import {
  collectChangedFiles,
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
  selectQualitySuites,
  writeJsonFile,
} from './common.mjs'

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('select.mjs')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const changedFiles = options.mode === 'all' ? [] : collectChangedFiles(rootDir, options.baseRef)
const selection = selectQualitySuites(config, changedFiles, options)

if (options.output) {
  writeJsonFile(resolve(rootDir, options.output), selection)
}

if (options.json) {
  console.info(JSON.stringify(selection, null, 2))
} else {
  console.info(`Quality selection: ${selection.requiredSuites.length} suite(s)`)
  for (const suiteId of selection.requiredSuites) {
    console.info(`- ${suiteId}`)
  }
  if (!selection.requiredSuites.length) {
    console.info('No suites selected. The worktree has no matching changes.')
  }
}
