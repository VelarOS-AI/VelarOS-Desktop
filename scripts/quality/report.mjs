import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import {
  findLatestRunDir,
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
  writeLatestRunPointer,
  writeRunArtifacts,
} from './common.mjs'

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('report.mjs')
  console.info('  --file <path>    Regenerate artifacts from a specific run.json file.')
  console.info('  --run-id <id>    Regenerate artifacts for a specific run id.')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const latestRunDir = findLatestRunDir(rootDir, config.artifactRoot)
const runJsonPath = options.file
  ? resolve(rootDir, options.file)
  : options.runId
    ? resolve(rootDir, config.artifactRoot, options.runId, 'run.json')
    : latestRunDir
      ? resolve(latestRunDir, 'run.json')
      : null

if (!runJsonPath) {
  throw new Error('No quality run found.')
}

const run = JSON.parse(readFileSync(runJsonPath, 'utf-8'))
const runDir = dirname(runJsonPath)
writeRunArtifacts(rootDir, run, runDir)
writeLatestRunPointer(rootDir, config.artifactRoot, run)

if (options.json) {
  console.info(JSON.stringify(run, null, 2))
} else {
  console.info(`Quality report regenerated for ${run.runId}`)
  console.info(`- ${run.artifacts.summary}`)
  console.info(`- ${run.artifacts.html}`)
}
