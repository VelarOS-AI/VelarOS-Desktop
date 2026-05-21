import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
} from './common.mjs'

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function normalizeStatusPayload(payload) {
  const assessment = payload.qualityAssessment ?? {
    status: payload.status,
    primaryFailureCategory: null,
    failedSuiteCount: 0,
    skippedSuiteCount: 0,
    failureCategories: {},
    failedSuites: [],
    skippedSuites: [],
    nextActions: [],
  }

  return {
    runId: payload.runId,
    status: payload.status,
    mode: payload.mode,
    startedAt: payload.startedAt,
    completedAt: payload.completedAt,
    durationMs: payload.durationMs,
    riskLevel: payload.riskLevel ?? payload.selection?.riskLevel ?? null,
    requiredSuites: payload.requiredSuites ?? payload.selection?.requiredSuites ?? [],
    changedFileCount:
      payload.changedFileCount ?? payload.selection?.changedFiles?.length ?? null,
    testSummary: payload.testSummary ?? null,
    qualityAssessment: assessment,
    runJsonPath: payload.runJsonPath ?? payload.artifacts?.runJson ?? null,
    summaryPath: payload.summaryPath ?? payload.artifacts?.summary ?? null,
    htmlPath: payload.htmlPath ?? payload.artifacts?.html ?? null,
    docsSyncPath: payload.docsSyncPath ?? payload.artifacts?.docsSync ?? null,
    docsSyncJsonPath: payload.docsSyncJsonPath ?? payload.artifacts?.docsSyncJson ?? null,
  }
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return 'unknown'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function printTextStatus(status) {
  console.info(`Quality status: ${status.status}`)
  console.info(`Run: ${status.runId}`)
  console.info(`Mode: ${status.mode ?? 'unknown'}`)
  console.info(`Risk: ${status.riskLevel ?? 'unknown'}`)
  console.info(`Duration: ${formatDuration(status.durationMs)}`)
  console.info(`Suites: ${status.requiredSuites.length ? status.requiredSuites.join(', ') : 'none'}`)

  if (status.testSummary) {
    console.info(
      `Tests: ${status.testSummary.tests}, failures: ${status.testSummary.failures}, errors: ${status.testSummary.errors}, skipped: ${status.testSummary.skipped}`
    )
  }

  const assessment = status.qualityAssessment
  if (assessment.primaryFailureCategory) {
    console.info(`Primary failure category: ${assessment.primaryFailureCategory}`)
  }

  if (assessment.failedSuites?.length) {
    console.info('Failed suites:')
    for (const suite of assessment.failedSuites) {
      console.info(`- ${suite.id} [${suite.failureCategory}]: ${suite.summary}`)
      if (suite.logPath) {
        console.info(`  log: ${suite.logPath}`)
      }
    }
  }

  if (assessment.skippedSuites?.length) {
    console.info('Skipped suites:')
    for (const suite of assessment.skippedSuites) {
      console.info(`- ${suite.id} [${suite.failureCategory}]: ${suite.summary}`)
    }
  }

  if (assessment.nextActions?.length) {
    console.info('Next actions:')
    for (const action of assessment.nextActions) {
      console.info(`- ${action}`)
    }
  } else {
    console.info('Next actions: none')
  }

  if (status.runJsonPath) {
    console.info(`Run JSON: ${status.runJsonPath}`)
  }
  if (status.summaryPath) {
    console.info(`Summary: ${status.summaryPath}`)
  }
  if (status.docsSyncPath) {
    console.info(`Docs sync: ${status.docsSyncPath}`)
  }
}

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('status.mjs')
  console.info('  --file <path>    Read a specific latest.json or run.json file.')
  console.info('  --run-id <id>    Read a specific run id from the artifact root.')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const statusPath = options.file
  ? resolve(rootDir, options.file)
  : options.runId
    ? resolve(rootDir, config.artifactRoot, options.runId, 'run.json')
    : resolve(rootDir, config.artifactRoot, 'latest.json')

if (!existsSync(statusPath)) {
  throw new Error(
    `No quality status found at ${statusPath}. Run "node scripts/quality/run.mjs --changed" first.`
  )
}

const status = normalizeStatusPayload(readJsonFile(statusPath))

if (options.json) {
  console.info(JSON.stringify(status, null, 2))
} else {
  printTextStatus(status)
}
