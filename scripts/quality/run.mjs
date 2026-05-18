import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

import {
  DefaultStatus,
  attachSuiteDiagnostic,
  collectChangedFiles,
  createRunId,
  ensureDir,
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
  safeFileStem,
  selectQualitySuites,
  summarizeJUnitReport,
  toRepoPath,
  writeJsonFile,
  writeLatestRunPointer,
  writeRunArtifacts,
} from './common.mjs'

const ExclusiveLock = '__quality_exclusive__'

function runCommand(command, options) {
  return new Promise((resolveRun) => {
    const startedAt = new Date().toISOString()
    const startedMs = performance.now()
    const logStream = createWriteStream(options.logPath, { flags: 'a' })
    const child = spawn(command, {
      cwd: options.cwd,
      env: { ...process.env, FORCE_COLOR: '0' },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let timedOut = false
    const timeout = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGTERM')
          setTimeout(() => child.kill('SIGKILL'), 3000).unref()
        }, options.timeoutMs)
      : null

    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk)
      logStream.write(chunk)
    })

    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk)
      logStream.write(chunk)
    })

    child.on('close', (exitCode, signal) => {
      if (timeout) clearTimeout(timeout)
      logStream.end()

      resolveRun({
        exitCode,
        signal,
        timedOut,
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: performance.now() - startedMs,
      })
    })
  })
}

function quoteShellArg(value) {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function buildSuiteReportArtifacts(suite, context) {
  const reports = []

  for (const report of suite.reports ?? []) {
    if (report.type === 'junit') {
      reports.push({
        type: 'junit',
        path: resolve(context.junitDir, `${safeFileStem(suite.id)}.xml`),
      })
    }
  }

  return reports
}

function buildSuiteCommand(suite, reportArtifacts) {
  let command = suite.command

  for (const artifact of reportArtifacts) {
    if (artifact.type === 'junit' && /^bun\s+test(?:\s|$)/.test(command)) {
      command += ` --reporter=junit --reporter-outfile=${quoteShellArg(artifact.path)}`
    }
  }

  return command
}

function getSuiteLocks(suite) {
  const locks = new Set(suite.resourceLocks ?? [])
  if (!suite.canRunInParallel) {
    locks.add(ExclusiveLock)
  }
  return [...locks]
}

function canStartSuite(suite, activeRuns, activeLocks, maxConcurrency) {
  if (activeRuns.size >= maxConcurrency) return false

  const locks = getSuiteLocks(suite)
  if (locks.includes(ExclusiveLock)) {
    return activeRuns.size === 0
  }

  if (activeLocks.has(ExclusiveLock)) return false
  return locks.every((lock) => !activeLocks.has(lock))
}

function getDependencyBlocker(suite, pendingSuites, activeRuns, resultsById) {
  for (const dependencyId of suite.dependsOn ?? []) {
    if (pendingSuites.has(dependencyId) || activeRuns.has(dependencyId)) {
      return { state: 'waiting', dependencyId }
    }

    const dependencyResult = resultsById.get(dependencyId)
    if (!dependencyResult) {
      return { state: 'waiting', dependencyId }
    }

    if (dependencyResult.status !== DefaultStatus.Passed) {
      return { state: 'blocked', dependencyId }
    }
  }

  return { state: 'ready', dependencyId: null }
}

function buildSkippedSuiteResult(suite, reason) {
  return {
    id: suite.id,
    title: suite.title,
    domain: suite.domain,
    tier: suite.tier,
    command: suite.command,
    status: DefaultStatus.Skipped,
    reasons: suite.reasons,
    skipReason: reason,
    logPath: null,
    scheduler: {
      canRunInParallel: suite.canRunInParallel,
      locks: getSuiteLocks(suite).filter((lock) => lock !== ExclusiveLock),
    },
  }
}

async function executeSuite(suite, context) {
  const logPath = resolve(context.suitesDir, `${safeFileStem(suite.id)}.log`)
  const locks = getSuiteLocks(suite)
  const reportArtifacts = buildSuiteReportArtifacts(suite, context)
  const command = buildSuiteCommand(suite, reportArtifacts)

  console.info(`\n[quality] ${suite.id}: ${command}`)
  const result = await runCommand(command, {
    cwd: context.rootDir,
    logPath,
    timeoutMs: suite.timeoutMs,
  })

  const status = result.exitCode === 0 && !result.timedOut ? DefaultStatus.Passed : DefaultStatus.Failed
  return {
    id: suite.id,
    title: suite.title,
    domain: suite.domain,
    tier: suite.tier,
    command,
    baseCommand: suite.command,
    status,
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    startedAt: result.startedAt,
    completedAt: result.completedAt,
    durationMs: result.durationMs,
    reasons: suite.reasons,
    logPath: toRepoPath(context.rootDir, logPath),
    reports: reportArtifacts.map((artifact) => {
      const report = {
        type: artifact.type,
        path: toRepoPath(context.rootDir, artifact.path),
      }

      if (artifact.type === 'junit') {
        report.summary = summarizeJUnitReport(artifact.path)
      }

      return report
    }),
    scheduler: {
      canRunInParallel: suite.canRunInParallel,
      locks: locks.filter((lock) => lock !== ExclusiveLock),
    },
  }
}

async function runSuites(selection, context) {
  const maxConcurrency = Math.max(1, context.maxConcurrency)
  const pendingSuites = new Map(selection.suites.map((suite) => [suite.id, suite]))
  const activeRuns = new Map()
  const activeLocks = new Set()
  const resultsById = new Map()

  let bailTriggeredBy = null

  function addActiveLocks(locks) {
    for (const lock of locks) {
      activeLocks.add(lock)
    }
  }

  function removeActiveLocks(locks) {
    for (const lock of locks) {
      activeLocks.delete(lock)
    }
  }

  function persistSuiteResult(result) {
    const resultWithDiagnostic = attachSuiteDiagnostic(result)
    resultsById.set(result.id, resultWithDiagnostic)
    writeJsonFile(resolve(context.suitesDir, `${safeFileStem(result.id)}.json`), resultWithDiagnostic)
  }

  return new Promise((resolveRun) => {
    function finishIfDone() {
      if (pendingSuites.size === 0 && activeRuns.size === 0) {
        resolveRun(selection.suites.map((suite) => resultsById.get(suite.id)).filter(Boolean))
      }
    }

    function skipPending(reason) {
      for (const suite of pendingSuites.values()) {
        persistSuiteResult(buildSkippedSuiteResult(suite, reason))
      }
      pendingSuites.clear()
    }

    function startSuite(suite) {
      const locks = getSuiteLocks(suite)
      pendingSuites.delete(suite.id)
      addActiveLocks(locks)

      const promise = executeSuite(suite, context)
        .then((result) => {
          persistSuiteResult(result)
          if (result.status === DefaultStatus.Failed && context.bail) {
            bailTriggeredBy = suite.id
          }
        })
        .catch((error) => {
          const failedResult = {
            ...buildSkippedSuiteResult(suite, 'runner error'),
            status: DefaultStatus.Failed,
            failureSummary: error instanceof Error ? error.message : String(error),
          }
          persistSuiteResult(failedResult)
          if (context.bail) {
            bailTriggeredBy = suite.id
          }
        })
        .finally(() => {
          activeRuns.delete(suite.id)
          removeActiveLocks(locks)
          schedule()
        })

      activeRuns.set(suite.id, promise)
    }

    function schedule() {
      if (bailTriggeredBy) {
        skipPending(`bail after ${bailTriggeredBy}`)
        finishIfDone()
        return
      }

      let madeProgress = true
      while (madeProgress) {
        madeProgress = false

        for (const suite of pendingSuites.values()) {
          const dependency = getDependencyBlocker(suite, pendingSuites, activeRuns, resultsById)
          if (dependency.state === 'waiting') {
            continue
          }

          if (dependency.state === 'blocked') {
            pendingSuites.delete(suite.id)
            persistSuiteResult(
              buildSkippedSuiteResult(suite, `dependency ${dependency.dependencyId} did not pass`)
            )
            madeProgress = true
            break
          }

          if (!canStartSuite(suite, activeRuns, activeLocks, maxConcurrency)) {
            continue
          }

          startSuite(suite)
          madeProgress = true
          break
        }
      }

      finishIfDone()
    }

    schedule()
  })
}

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('run.mjs')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const changedFiles = options.mode === 'all' ? [] : collectChangedFiles(rootDir, options.baseRef)
const selection = selectQualitySuites(config, changedFiles, options)

if (options.dryRun) {
  console.info(JSON.stringify(selection, null, 2))
  process.exit(0)
}

const runId = options.runId ?? createRunId()
const runDir = resolve(rootDir, config.artifactRoot, runId)
const suitesDir = resolve(runDir, 'suites')
const junitDir = resolve(runDir, 'junit')

ensureDir(suitesDir)
ensureDir(junitDir)
writeJsonFile(resolve(runDir, 'selection.json'), selection)

const runStartedAt = new Date().toISOString()
const runStartedMs = performance.now()
const run = {
  schemaVersion: 1,
  runId,
  status: DefaultStatus.Passed,
  mode: options.mode,
  baseRef: options.baseRef,
  cwd: rootDir,
  startedAt: runStartedAt,
  completedAt: null,
  durationMs: null,
  selection: {
    ...selection,
    suites: selection.suites.map((suite) => ({
      id: suite.id,
      title: suite.title,
      domain: suite.domain,
      tier: suite.tier,
      reasons: suite.reasons,
    })),
  },
  suites: [],
  artifacts: {},
  scheduler: {
    maxConcurrency: config.maxConcurrency ?? 1,
    strategy: 'resource-locks',
  },
}

if (!selection.suites.length) {
  run.status = DefaultStatus.Skipped
}

run.suites = await runSuites(selection, {
  bail: options.bail,
  junitDir,
  maxConcurrency: config.maxConcurrency ?? 1,
  rootDir,
  suitesDir,
})

if (run.suites.some((suite) => suite.status === DefaultStatus.Failed)) {
  run.status = DefaultStatus.Failed
}

run.completedAt = new Date().toISOString()
run.durationMs = performance.now() - runStartedMs
writeRunArtifacts(rootDir, run, runDir)
writeLatestRunPointer(rootDir, config.artifactRoot, run)

if (options.json) {
  console.info(JSON.stringify(run, null, 2))
} else {
  console.info(`\n[quality] run ${run.runId}: ${run.status}`)
  console.info(`[quality] summary: ${run.artifacts.summary}`)
  console.info(`[quality] report: ${run.artifacts.html}`)
}

process.exit(run.status === DefaultStatus.Failed ? 1 : 0)
