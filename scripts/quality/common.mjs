import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ScriptDir = dirname(fileURLToPath(import.meta.url))
const DefaultStatus = {
  Passed: 'passed',
  Failed: 'failed',
  Skipped: 'skipped',
}

function normalizePath(filePath) {
  return filePath.split(sep).join('/').replaceAll('\\', '/')
}

function findProjectRoot(startDir = ScriptDir) {
  let currentDir = startDir

  while (true) {
    if (existsSync(resolve(currentDir, 'package.json')) && existsSync(resolve(currentDir, 'src'))) {
      return currentDir
    }

    const parentDir = dirname(currentDir)
    if (parentDir === currentDir) {
      throw new Error(`Unable to locate project root from ${startDir}`)
    }

    currentDir = parentDir
  }
}

function ensureDir(dirPath) {
  mkdirSync(dirPath, { recursive: true })
}

function writeJsonFile(filePath, value) {
  ensureDir(dirname(filePath))
  writeFileSync(`${filePath}.tmp`, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(`${filePath}.tmp`, filePath)
}

function runGit(rootDir, args) {
  return spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf-8',
  })
}

function parseNameStatusLine(line) {
  const parts = line.split('\t').filter(Boolean)
  if (!parts.length) return []

  const status = parts[0]
  if (status.startsWith('R') || status.startsWith('C')) {
    return parts.slice(1)
  }

  return parts.slice(1, 2)
}

function parseStatusPath(rawPath) {
  const path = rawPath.replace(/^"|"$/g, '')
  const renameArrow = ' -> '
  if (path.includes(renameArrow)) {
    return path.slice(path.indexOf(renameArrow) + renameArrow.length)
  }

  return path
}

function collectChangedFiles(rootDir, baseRef = null) {
  const changed = new Set()

  if (baseRef) {
    const diff = runGit(rootDir, ['diff', '--name-status', baseRef, '--'])
    if (diff.status === 0) {
      for (const line of diff.stdout.split('\n')) {
        for (const path of parseNameStatusLine(line.trim())) {
          if (path) changed.add(normalizePath(path))
        }
      }
    }
  }

  const status = runGit(rootDir, ['status', '--porcelain', '--untracked-files=all'])
  if (status.status === 0) {
    for (const line of status.stdout.split('\n')) {
      if (!line.trim()) continue

      const path = parseStatusPath(line.slice(3).trim())
      if (path) changed.add(normalizePath(path))
    }
  }

  return [...changed].sort()
}

function parseQualityArgs(argv) {
  const options = {
    mode: 'changed',
    suites: [],
    baseRef: null,
    output: null,
    file: null,
    runId: null,
    objective: null,
    taskMode: null,
    maxRounds: null,
    qualityPolicy: null,
    targetBranch: null,
    allowPromotion: false,
    json: false,
    bail: false,
    dryRun: false,
    allLogs: false,
    help: false,
  }

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]

    if (arg === '--changed') {
      options.mode = 'changed'
    } else if (arg === '--all') {
      options.mode = 'all'
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--bail') {
      options.bail = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--all-logs') {
      options.allLogs = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--suite') {
      options.suites.push(argv[++index])
    } else if (arg.startsWith('--suite=')) {
      options.suites.push(arg.slice('--suite='.length))
    } else if (arg === '--base') {
      options.baseRef = argv[++index]
    } else if (arg.startsWith('--base=')) {
      options.baseRef = arg.slice('--base='.length)
    } else if (arg === '--output') {
      options.output = argv[++index]
    } else if (arg.startsWith('--output=')) {
      options.output = arg.slice('--output='.length)
    } else if (arg === '--file') {
      options.file = argv[++index]
    } else if (arg.startsWith('--file=')) {
      options.file = arg.slice('--file='.length)
    } else if (arg === '--run-id') {
      options.runId = argv[++index]
    } else if (arg.startsWith('--run-id=')) {
      options.runId = arg.slice('--run-id='.length)
    } else if (arg === '--objective') {
      options.objective = argv[++index]
    } else if (arg.startsWith('--objective=')) {
      options.objective = arg.slice('--objective='.length)
    } else if (arg === '--mode') {
      options.taskMode = argv[++index]
    } else if (arg.startsWith('--mode=')) {
      options.taskMode = arg.slice('--mode='.length)
    } else if (arg === '--max-rounds') {
      options.maxRounds = Number(argv[++index])
    } else if (arg.startsWith('--max-rounds=')) {
      options.maxRounds = Number(arg.slice('--max-rounds='.length))
    } else if (arg === '--quality-policy') {
      options.qualityPolicy = argv[++index]
    } else if (arg.startsWith('--quality-policy=')) {
      options.qualityPolicy = arg.slice('--quality-policy='.length)
    } else if (arg === '--target-branch') {
      options.targetBranch = argv[++index]
    } else if (arg.startsWith('--target-branch=')) {
      options.targetBranch = arg.slice('--target-branch='.length)
    } else if (arg === '--allow-promotion') {
      options.allowPromotion = true
    } else {
      throw new Error(`Unknown quality argument: ${arg}`)
    }
  }

  return options
}

function printHelp(commandName) {
  console.info(`Usage: node scripts/quality/${commandName} [--changed|--all] [--suite <id>] [--base <ref>]`)
  console.info('')
  console.info('Common options:')
  console.info('  --changed       Select suites from git changes. This is the default.')
  console.info('  --all           Select every registered suite.')
  console.info('  --suite <id>    Select a specific suite. Can be repeated.')
  console.info('  --base <ref>    Include git diff from the given base ref.')
  console.info('  --quality-policy <policy>  changed | focused | full.')
  console.info('  --json          Print machine-readable JSON where supported.')
}

function escapeRegexChar(char) {
  return /[$()*+.?[\\\]^{|}]/.test(char) ? `\\${char}` : char
}

function compileGlob(pattern) {
  const normalized = normalizePath(pattern)
  let source = '^'

  for (let index = 0; index < normalized.length; index++) {
    const char = normalized[index]

    if (char === '*') {
      if (normalized[index + 1] === '*') {
        index++
        if (normalized[index + 1] === '/') {
          index++
          source += '(?:.*/)?'
        } else {
          source += '.*'
        }
      } else {
        source += '[^/]*'
      }
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += escapeRegexChar(char)
    }
  }

  return new RegExp(`${source}$`)
}

const GlobCache = new Map()

function matchesGlob(filePath, pattern) {
  if (!GlobCache.has(pattern)) {
    GlobCache.set(pattern, compileGlob(pattern))
  }

  return GlobCache.get(pattern).test(normalizePath(filePath))
}

function suiteMatchesChangedFile(suite, changedFile) {
  return suite.paths.some((pattern) => matchesGlob(changedFile, pattern))
}

function getSuiteMap(config) {
  const suiteMap = new Map()

  for (const suite of config.suites) {
    if (suiteMap.has(suite.id)) {
      throw new Error(`Duplicate quality suite id: ${suite.id}`)
    }
    suiteMap.set(suite.id, suite)
  }

  return suiteMap
}

function addReason(reasonBySuite, suiteId, reason) {
  const existing = reasonBySuite.get(suiteId) ?? []
  if (!existing.includes(reason)) {
    existing.push(reason)
  }
  reasonBySuite.set(suiteId, existing)
}

function expandDependencies(suiteMap, selectedIds, reasonBySuite) {
  let changed = true

  while (changed) {
    changed = false

    for (const suiteId of [...selectedIds]) {
      const suite = suiteMap.get(suiteId)
      if (!suite) {
        throw new Error(`Unknown quality suite id: ${suiteId}`)
      }

      for (const dependencyId of suite.dependsOn ?? []) {
        if (!suiteMap.has(dependencyId)) {
          throw new Error(`Suite ${suiteId} depends on unknown suite ${dependencyId}`)
        }

        if (!selectedIds.has(dependencyId)) {
          selectedIds.add(dependencyId)
          addReason(reasonBySuite, dependencyId, `dependency of ${suiteId}`)
          changed = true
        }
      }
    }
  }
}

function inferRiskLevel(domains, changedFiles) {
  const highRiskDomains = new Set([
    'database',
    'execution',
    'self-iteration',
    'agent-runtime',
    'model-runtime',
    'shared',
  ])

  if (domains.some((domain) => highRiskDomains.has(domain))) return 'high'
  if (domains.length > 2 || changedFiles.length > 12) return 'medium'
  if (domains.length > 0) return 'low'
  return 'none'
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

function selectQualitySuites(config, changedFiles, options) {
  const suiteMap = getSuiteMap(config)
  const selectedIds = new Set()
  const reasonBySuite = new Map()
  const qualityPolicy =
    options.qualityPolicy ?? (options.mode === 'all' ? 'full' : config.defaultMode ?? 'changed')

  for (const suiteId of options.suites) {
    if (!suiteMap.has(suiteId)) {
      throw new Error(`Unknown quality suite id: ${suiteId}`)
    }
    selectedIds.add(suiteId)
    addReason(reasonBySuite, suiteId, 'explicit suite selection')
  }

  if (options.mode === 'all') {
    for (const suite of config.suites) {
      selectedIds.add(suite.id)
      addReason(reasonBySuite, suite.id, 'all suites requested')
    }
  } else if (options.suites.length === 0 && changedFiles.length > 0) {
    for (const suite of config.suites) {
      if (suite.manual) continue

      if (suite.alwaysRunOnChanged) {
        selectedIds.add(suite.id)
        addReason(reasonBySuite, suite.id, 'always runs for changed worktree')
        continue
      }

      const matchedFile = changedFiles.find((changedFile) => suiteMatchesChangedFile(suite, changedFile))
      if (matchedFile) {
        selectedIds.add(suite.id)
        addReason(reasonBySuite, suite.id, `matched ${matchedFile}`)
      }
    }
  }

  if (qualityPolicy === 'focused' && options.mode !== 'all' && options.suites.length === 0) {
    const focusedIds = new Set()
    const focusedReasonBySuite = new Map()

    for (const suite of config.suites) {
      if (suite.manual || suite.alwaysRunOnChanged) continue

      const matchedFile = changedFiles.find((changedFile) => suiteMatchesChangedFile(suite, changedFile))
      if (!matchedFile) continue

      focusedIds.add(suite.id)
      addReason(focusedReasonBySuite, suite.id, `focused match ${matchedFile}`)
    }

    if (focusedIds.size > 0) {
      selectedIds.clear()
      reasonBySuite.clear()
      for (const suiteId of focusedIds) {
        selectedIds.add(suiteId)
        for (const reason of focusedReasonBySuite.get(suiteId) ?? []) {
          addReason(reasonBySuite, suiteId, reason)
        }
      }
    }
  }

  expandDependencies(suiteMap, selectedIds, reasonBySuite)

  const selectedSuites = config.suites
    .filter((suite) => selectedIds.has(suite.id))
    .map((suite) => ({
      ...suite,
      reasons: reasonBySuite.get(suite.id) ?? [],
    }))

  const selectedDomains = unique(selectedSuites.map((suite) => suite.domain))
  const relatedDocs = unique(selectedSuites.flatMap((suite) => suite.relatedDocs ?? []))
  const changedDocs = changedFiles.filter((filePath) => filePath.startsWith('docs/'))
  const skippedSuites = config.suites
    .filter((suite) => !selectedIds.has(suite.id))
    .map((suite) => ({
      id: suite.id,
      reason:
        qualityPolicy === 'focused' &&
        options.mode !== 'all' &&
        options.suites.length === 0 &&
        suite.alwaysRunOnChanged
          ? 'focused policy skips always-run suite'
          : suite.manual
            ? 'manual suite'
            : changedFiles.length
              ? 'no matching changed path'
              : 'no changed files',
    }))

  return {
    changedFiles,
    qualityPolicy,
    affectedDomains: selectedDomains,
    requiredSuites: selectedSuites.map((suite) => suite.id),
    optionalSuites: [],
    skippedSuites,
    documentationCandidates: unique([...relatedDocs, ...changedDocs]),
    riskLevel: inferRiskLevel(selectedDomains, changedFiles),
    suites: selectedSuites,
  }
}

async function loadQualityConfig(rootDir) {
  const configPath = resolve(rootDir, 'quality.config.mjs')
  const moduleUrl = pathToFileURL(configPath).href
  const configModule = await import(moduleUrl)
  const config = configModule.default ?? configModule.qualityConfig

  if (!config || !Array.isArray(config.suites)) {
    throw new Error('quality.config.mjs must export a config object with a suites array.')
  }

  return config
}

function createRunId(prefix = 'quality') {
  const timestamp = new Date().toISOString().replaceAll('-', '').replaceAll(':', '').replace(/\.\d+Z$/, 'Z')
  return `${prefix}-${timestamp}-${process.pid}`
}

function safeFileStem(value) {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '_')
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '0ms'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatCount(value) {
  return Number.isFinite(value) ? String(value) : ''
}

function toRepoPath(rootDir, filePath) {
  return normalizePath(relative(rootDir, filePath))
}

function escapeMarkdownCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')
}

function decodeXmlEntity(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

function parseXmlAttributes(source) {
  const attributes = {}

  for (const match of source.matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)="([^"]*)"/g)) {
    attributes[match[1]] = decodeXmlEntity(match[2])
  }

  return attributes
}

function parseNumericAttribute(attributes, name) {
  const value = Number(attributes[name] ?? 0)
  return Number.isFinite(value) ? value : 0
}

function normalizeXmlText(value) {
  return decodeXmlEntity(value.replaceAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    .replaceAll(/\s+/g, ' ')
    .trim()
}

function findChildTag(body, tagName) {
  const childPattern = new RegExp(
    `<${tagName}\\b([^>]*)>([\\s\\S]*?)<\\/${tagName}>|<${tagName}\\b([^>]*)\\/>`
  )
  const match = body.match(childPattern)
  if (!match) return null

  return {
    attributes: parseXmlAttributes(match[1] ?? match[3] ?? ''),
    text: normalizeXmlText(match[2] ?? ''),
  }
}

function summarizeJUnitReport(reportPath) {
  if (!existsSync(reportPath)) {
    return {
      exists: false,
      tests: 0,
      failures: 0,
      errors: 0,
      skipped: 0,
      timeSeconds: 0,
      suiteCount: 0,
      failedTestCases: [],
    }
  }

  const xml = readFileSync(reportPath, 'utf-8')
  const rootMatch = xml.match(/<testsuites\b([^>]*)>/) ?? xml.match(/<testsuite\b([^>]*)>/)
  const rootAttributes = parseXmlAttributes(rootMatch?.[1] ?? '')
  const failedTestCases = []

  let testcaseCount = 0
  let failureCount = 0
  let errorCount = 0
  let skippedCount = 0

  const testcasePattern = /<testcase\b([^>]*?)\/>|<testcase\b([^>]*?)>([\s\S]*?)<\/testcase>/g
  for (const match of xml.matchAll(testcasePattern)) {
    testcaseCount++

    const attributes = parseXmlAttributes(match[1] ?? match[2] ?? '')
    const body = match[3] ?? ''
    const failure = findChildTag(body, 'failure')
    const error = findChildTag(body, 'error')
    const skipped = findChildTag(body, 'skipped')

    if (skipped) skippedCount++
    if (failure) failureCount++
    if (error) errorCount++

    const problem = failure ?? error
    if (problem) {
      const line = Number(attributes.line)
      failedTestCases.push({
        name: attributes.name ?? '',
        file: attributes.file ?? '',
        line: Number.isFinite(line) ? line : null,
        classname: attributes.classname ?? '',
        failureType: failure ? 'failure' : 'error',
        message: problem.attributes.message ?? problem.text,
        details: problem.text.slice(0, 2_000),
      })
    }
  }

  const suiteCount = [...xml.matchAll(/<testsuite\b/g)].length

  return {
    exists: true,
    tests: parseNumericAttribute(rootAttributes, 'tests') || testcaseCount,
    failures: parseNumericAttribute(rootAttributes, 'failures') || failureCount,
    errors: parseNumericAttribute(rootAttributes, 'errors') || errorCount,
    skipped: parseNumericAttribute(rootAttributes, 'skipped') || skippedCount,
    timeSeconds: parseNumericAttribute(rootAttributes, 'time'),
    suiteCount,
    failedTestCases,
  }
}

function buildRunTestSummary(run) {
  const summaries = run.suites.flatMap((suite) =>
    (suite.reports ?? [])
      .filter((report) => report.type === 'junit' && report.summary)
      .map((report) => ({
        suiteId: suite.id,
        ...report.summary,
      }))
  )

  if (!summaries.length) return null

  return {
    tests: summaries.reduce((sum, summary) => sum + summary.tests, 0),
    failures: summaries.reduce((sum, summary) => sum + summary.failures, 0),
    errors: summaries.reduce((sum, summary) => sum + summary.errors, 0),
    skipped: summaries.reduce((sum, summary) => sum + summary.skipped, 0),
    suiteCount: summaries.reduce((sum, summary) => sum + summary.suiteCount, 0),
    failedTestCases: summaries.flatMap((summary) =>
      summary.failedTestCases.map((testCase) => ({
        suiteId: summary.suiteId,
        ...testCase,
      }))
    ),
  }
}

function getJUnitSummary(suite) {
  return (suite.reports ?? []).find((report) => report.type === 'junit')?.summary ?? null
}

function getSuiteFailureCategory(suite) {
  if (suite.status === DefaultStatus.Passed) return null

  if (suite.status === DefaultStatus.Skipped) {
    if (suite.skipReason?.startsWith('dependency ')) return 'dependency'
    if (suite.skipReason?.startsWith('bail after ')) return 'bail'
    return 'skipped'
  }

  if (suite.timedOut) return 'timeout'

  const junitSummary = getJUnitSummary(suite)
  if (junitSummary && junitSummary.failures + junitSummary.errors > 0) {
    return 'test'
  }

  if (suite.failureSummary) return 'runner'

  if (suite.id === 'architecture' || /\bcheck:architecture\b/.test(suite.command ?? '')) {
    return 'architecture'
  }

  if (suite.id.startsWith('typecheck:') || /\btsc\b/.test(suite.command ?? '')) {
    return 'typecheck'
  }

  if (suite.id === 'check:migrations') return 'migration'
  if (suite.id === 'component-library') return 'documentation'
  if (/^bun\s+test(?:\s|$)/.test(suite.baseCommand ?? suite.command ?? '')) return 'test'

  return 'command'
}

function buildSuiteNextActions(suite, failureCategory) {
  switch (failureCategory) {
    case null:
      return []
    case 'architecture':
      return [
        'Read the suite log and fix arch-guard violations before expanding validation.',
        'If the change intentionally adds a root script, package boundary, or architecture rule, update the matching contract in code and docs.',
      ]
    case 'typecheck':
      return [
        'Fix TypeScript errors in the reported project before running broader tests.',
        'Prefer the narrowest source-level fix over changing tsconfig unless the contract really changed.',
      ]
    case 'test':
      return [
        'Inspect failedTestCases and the suite log, then fix the behavior or update the test only if the contract intentionally changed.',
        'Re-run the same suite before running the changed-files quality gate again.',
      ]
    case 'timeout':
      return [
        'Inspect the suite log for the last completed step and check for hung subprocesses or shared resource contention.',
        'Re-run the suite alone after fixing the hang or adjusting the suite timeout.',
      ]
    case 'migration':
      return [
        'Fix migration naming, numbering, or continuity before running storage tests.',
      ]
    case 'documentation':
      return [
        'Regenerate or update the component/library documentation required by the suite.',
      ]
    case 'dependency':
      return [
        'Fix the dependency suite first; this suite was skipped because its prerequisite did not pass.',
      ]
    case 'bail':
      return [
        'Resolve the earlier failing suite, then re-run without relying on the skipped result.',
      ]
    case 'runner':
      return [
        'Fix the quality runner error before interpreting the suite result as a product failure.',
      ]
    case 'skipped':
      return [
        'Review the skip reason and re-run explicitly if this suite is required for the change.',
      ]
    default:
      return [
        'Read the suite log and classify whether the failure is test, typecheck, architecture, timeout, or runner related.',
      ]
  }
}

function buildSuiteDiagnostic(suite) {
  const failureCategory = getSuiteFailureCategory(suite)
  const junitSummary = getJUnitSummary(suite)

  if (suite.status === DefaultStatus.Passed) {
    return {
      failureCategory: null,
      summary: 'Suite passed.',
      nextActions: [],
    }
  }

  if (suite.status === DefaultStatus.Skipped) {
    return {
      failureCategory,
      summary: suite.skipReason ? `Suite skipped: ${suite.skipReason}.` : 'Suite skipped.',
      nextActions: buildSuiteNextActions(suite, failureCategory),
    }
  }

  const problemCount = junitSummary ? junitSummary.failures + junitSummary.errors : 0
  const summaryByCategory = {
    architecture: 'Architecture guard failed.',
    typecheck: 'TypeScript typecheck failed.',
    test: problemCount
      ? `${problemCount} test failure/error(s) reported by JUnit.`
      : 'Test command failed without JUnit failure details.',
    timeout: 'Suite timed out.',
    migration: 'Migration check failed.',
    documentation: 'Documentation or generated artifact freshness check failed.',
    runner: suite.failureSummary ?? 'Quality runner failed while executing the suite.',
    command: `Command exited with ${suite.exitCode ?? 'unknown'}.`,
  }

  return {
    failureCategory,
    summary: summaryByCategory[failureCategory] ?? 'Suite failed.',
    nextActions: buildSuiteNextActions(suite, failureCategory),
  }
}

function attachSuiteDiagnostic(suite) {
  const diagnostic = buildSuiteDiagnostic(suite)
  return {
    ...suite,
    failureCategory: diagnostic.failureCategory,
    diagnostic,
    nextActions: diagnostic.nextActions,
  }
}

function buildRunQualityAssessment(run) {
  const suites = run.suites.map((suite) => attachSuiteDiagnostic(suite))
  const failedSuites = suites.filter((suite) => suite.status === DefaultStatus.Failed)
  const skippedSuites = suites.filter((suite) => suite.status === DefaultStatus.Skipped)
  const failureCategories = {}

  for (const suite of [...failedSuites, ...skippedSuites]) {
    const category = suite.failureCategory ?? 'unknown'
    failureCategories[category] = (failureCategories[category] ?? 0) + 1
  }

  const nextActions = unique(
    failedSuites.length
      ? failedSuites.flatMap((suite) => suite.nextActions ?? [])
      : skippedSuites.flatMap((suite) => suite.nextActions ?? [])
  )

  return {
    status: failedSuites.length ? DefaultStatus.Failed : run.status,
    primaryFailureCategory: failedSuites[0]?.failureCategory ?? skippedSuites[0]?.failureCategory ?? null,
    failedSuiteCount: failedSuites.length,
    skippedSuiteCount: skippedSuites.length,
    failureCategories,
    failedSuites: failedSuites.map((suite) => ({
      id: suite.id,
      title: suite.title,
      failureCategory: suite.failureCategory,
      summary: suite.diagnostic.summary,
      logPath: suite.logPath,
      nextActions: suite.nextActions,
      failedTestCases: getJUnitSummary(suite)?.failedTestCases.slice(0, 20) ?? [],
    })),
    skippedSuites: skippedSuites.map((suite) => ({
      id: suite.id,
      title: suite.title,
      failureCategory: suite.failureCategory,
      summary: suite.diagnostic.summary,
      skipReason: suite.skipReason,
      nextActions: suite.nextActions,
    })),
    nextActions,
  }
}

function writeSummary(run, runDir) {
  const testSummary = run.testSummary ?? buildRunTestSummary(run)
  const qualityAssessment = run.qualityAssessment ?? buildRunQualityAssessment(run)
  const lines = [
    `# VelarOS Quality Run ${run.runId}`,
    '',
    `- Status: ${run.status}`,
    `- Started: ${run.startedAt}`,
    `- Completed: ${run.completedAt ?? 'not completed'}`,
    `- Duration: ${formatDuration(run.durationMs ?? 0)}`,
    `- Mode: ${run.mode}`,
    `- Risk: ${run.selection.riskLevel}`,
    `- Scheduler: ${run.scheduler?.strategy ?? 'serial'} / max ${run.scheduler?.maxConcurrency ?? 1}`,
    ...(testSummary
      ? [
          `- Tests: ${testSummary.tests}, failures: ${testSummary.failures}, errors: ${testSummary.errors}, skipped: ${testSummary.skipped}`,
        ]
      : []),
    ...(qualityAssessment.primaryFailureCategory
      ? [`- Primary failure category: ${qualityAssessment.primaryFailureCategory}`]
      : []),
    '',
    '## Changed Files',
    '',
    ...(run.selection.changedFiles.length
      ? run.selection.changedFiles.map((filePath) => `- ${filePath}`)
      : ['- No changed files detected.']),
    '',
    '## Selected Suites',
    '',
    '| Suite | Status | Category | Duration | Tests | Failures | Reason |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...run.suites.map((suite) => {
      const reason = suite.reasons?.join('; ') || suite.skipReason || 'selected'
      const junitSummary = (suite.reports ?? []).find((report) => report.type === 'junit')?.summary
      const failures = junitSummary ? junitSummary.failures + junitSummary.errors : Number.NaN
      return `| ${escapeMarkdownCell(suite.id)} | ${suite.status} | ${suite.failureCategory ?? ''} | ${formatDuration(suite.durationMs ?? 0)} | ${formatCount(junitSummary?.tests)} | ${formatCount(failures)} | ${escapeMarkdownCell(reason)} |`
    }),
  ]

  const failedSuites = run.suites.filter((suite) => suite.status === DefaultStatus.Failed)
  if (failedSuites.length) {
    lines.push('', '## Failures', '')
    for (const suite of failedSuites) {
      const category = suite.failureCategory ?? 'unknown'
      const summary = suite.diagnostic?.summary ?? 'Suite failed.'
      lines.push(`- ${suite.id} [${category}]: ${summary} Log: ${suite.logPath}`)
    }
  }

  if (qualityAssessment.nextActions.length) {
    lines.push('', '## Next Actions', '')
    for (const action of qualityAssessment.nextActions) {
      lines.push(`- ${action}`)
    }
  }

  if (testSummary?.failedTestCases.length) {
    lines.push('', '## Failed Test Cases', '')
    for (const testCase of testSummary.failedTestCases.slice(0, 20)) {
      const location = testCase.file ? `${testCase.file}${testCase.line ? `:${testCase.line}` : ''}` : 'unknown location'
      lines.push(
        `- ${testCase.suiteId}: ${testCase.name} (${location}) ${testCase.message ? `- ${testCase.message}` : ''}`
      )
    }
  }

  if (run.selection.documentationCandidates.length) {
    lines.push('', '## Documentation Candidates', '')
    for (const docPath of run.selection.documentationCandidates) {
      lines.push(`- ${docPath}`)
    }
  }

  if (run.docsSync) {
    lines.push('', '## Docs Sync', '')
    lines.push(`- Status: ${run.docsSync.status}`)
    if (run.artifacts?.docsSync) {
      lines.push(`- Report: ${run.artifacts.docsSync}`)
    }
    if (run.docsSync.pendingDocs.length) {
      for (const docPath of run.docsSync.pendingDocs) {
        lines.push(`- Pending: ${docPath}`)
      }
    }
  }

  const reportArtifacts = run.suites.flatMap((suite) =>
    (suite.reports ?? []).map((report) => ({
      suiteId: suite.id,
      ...report,
    }))
  )
  if (reportArtifacts.length) {
    lines.push('', '## Report Artifacts', '')
    for (const artifact of reportArtifacts) {
      lines.push(`- ${artifact.suiteId} ${artifact.type}: ${artifact.path}`)
    }
  }

  const summaryPath = resolve(runDir, 'summary.md')
  writeFileSync(summaryPath, `${lines.join('\n')}\n`)
  return summaryPath
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function writeHtml(run, runDir) {
  const rows = run.suites
    .map((suite) => {
      const reason = suite.reasons?.join('; ') || suite.skipReason || 'selected'
      const junitSummary = (suite.reports ?? []).find((report) => report.type === 'junit')?.summary
      const failures = junitSummary ? junitSummary.failures + junitSummary.errors : ''
      return `<tr><td>${escapeHtml(suite.id)}</td><td>${escapeHtml(suite.status)}</td><td>${escapeHtml(suite.failureCategory ?? '')}</td><td>${escapeHtml(formatDuration(suite.durationMs ?? 0))}</td><td>${escapeHtml(formatCount(junitSummary?.tests))}</td><td>${escapeHtml(formatCount(failures))}</td><td>${escapeHtml(reason)}</td></tr>`
    })
    .join('\n')
  const docsSyncRows = (run.docsSync?.documentationCandidates ?? [])
    .map((docPath) => {
      const changed = run.docsSync.changedDocs.includes(docPath) ? 'changed' : 'pending review'
      return `<tr><td>${escapeHtml(docPath)}</td><td>${escapeHtml(changed)}</td></tr>`
    })
    .join('\n')

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>VelarOS Quality Run ${escapeHtml(run.runId)}</title>
  <style>
    body { color: #18181b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 32px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border-bottom: 1px solid #e4e4e7; padding: 8px 10px; text-align: left; }
    .meta { color: #52525b; }
  </style>
</head>
<body>
  <h1>VelarOS Quality Run</h1>
  <p class="meta">${escapeHtml(run.runId)} · ${escapeHtml(run.status)} · ${escapeHtml(formatDuration(run.durationMs ?? 0))}</p>
  <h2>Suites</h2>
  <table>
    <thead><tr><th>Suite</th><th>Status</th><th>Category</th><th>Duration</th><th>Tests</th><th>Failures</th><th>Reason</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <h2>Docs Sync</h2>
  <p class="meta">${escapeHtml(run.docsSync?.status ?? 'unknown')}</p>
  <table>
    <thead><tr><th>Document</th><th>State</th></tr></thead>
    <tbody>${docsSyncRows || '<tr><td>none</td><td>not required</td></tr>'}</tbody>
  </table>
</body>
</html>
`

  const htmlDir = resolve(runDir, 'html')
  ensureDir(htmlDir)
  const htmlPath = resolve(htmlDir, 'index.html')
  writeFileSync(htmlPath, html)
  return htmlPath
}

function buildDocsSyncReport(run) {
  const changedFiles = run.selection?.changedFiles ?? []
  const changedDocs = changedFiles.filter((filePath) => filePath.startsWith('docs/'))
  const documentationCandidates = run.selection?.documentationCandidates ?? []
  const pendingDocs = documentationCandidates.filter((docPath) => !changedDocs.includes(docPath))
  const status =
    documentationCandidates.length === 0
      ? 'not-required'
      : pendingDocs.length === 0
        ? 'satisfied'
        : 'review-required'

  const nextActions = {
    'not-required': [],
    satisfied: ['Keep the documentation changes attached to the same task evidence.'],
    'review-required': [
      'Review the documentation candidates and update the ones whose public contract changed.',
      'If no documentation update is needed, mention the reason in the final task report.',
    ],
  }

  return {
    schemaVersion: 1,
    kind: 'velaros.qualityDocsSync',
    generatedAt: new Date().toISOString(),
    runId: run.runId,
    status,
    changedDocs,
    documentationCandidates,
    pendingDocs,
    nextActions: nextActions[status],
  }
}

function writeDocsSync(run, runDir) {
  const report = buildDocsSyncReport(run)
  const jsonPath = resolve(runDir, 'docs-sync.json')
  const markdownPath = resolve(runDir, 'docs-sync.md')
  writeJsonFile(jsonPath, report)

  const lines = [
    `# Docs Sync ${run.runId}`,
    '',
    `- Status: ${report.status}`,
    `- Generated: ${report.generatedAt}`,
    '',
    '## Documentation Candidates',
    '',
    ...(report.documentationCandidates.length
      ? report.documentationCandidates.map((docPath) => `- ${docPath}`)
      : ['- none']),
    '',
    '## Changed Docs',
    '',
    ...(report.changedDocs.length ? report.changedDocs.map((docPath) => `- ${docPath}`) : ['- none']),
    '',
    '## Pending Review',
    '',
    ...(report.pendingDocs.length ? report.pendingDocs.map((docPath) => `- ${docPath}`) : ['- none']),
  ]

  if (report.nextActions.length) {
    lines.push('', '## Next Actions', '')
    for (const action of report.nextActions) {
      lines.push(`- ${action}`)
    }
  }

  writeFileSync(markdownPath, `${lines.join('\n')}\n`)

  return {
    report,
    jsonPath,
    markdownPath,
  }
}

function buildLatestRunPointer(rootDir, run) {
  return {
    schemaVersion: 1,
    runId: run.runId,
    status: run.status,
    mode: run.mode,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    durationMs: run.durationMs,
    riskLevel: run.selection?.riskLevel ?? null,
    requiredSuites: run.selection?.requiredSuites ?? [],
    changedFileCount: run.selection?.changedFiles?.length ?? 0,
    artifacts: run.artifacts,
    testSummary: run.testSummary,
    qualityAssessment: run.qualityAssessment,
    runJsonPath: run.artifacts?.runJson ?? null,
    summaryPath: run.artifacts?.summary ?? null,
    htmlPath: run.artifacts?.html ?? null,
    docsSyncPath: run.artifacts?.docsSync ?? null,
    docsSyncJsonPath: run.artifacts?.docsSyncJson ?? null,
    absoluteRunJsonPath: run.artifacts?.runJson ? resolve(rootDir, run.artifacts.runJson) : null,
  }
}

function writeLatestRunPointer(rootDir, artifactRoot, run) {
  const latestPath = resolve(rootDir, artifactRoot, 'latest.json')
  const latest = buildLatestRunPointer(rootDir, run)
  writeJsonFile(latestPath, latest)
  return latestPath
}

function writeRunArtifacts(rootDir, run, runDir) {
  run.suites = run.suites.map((suite) => attachSuiteDiagnostic(suite))
  run.testSummary = buildRunTestSummary(run)
  run.qualityAssessment = buildRunQualityAssessment(run)
  const docsSync = writeDocsSync(run, runDir)
  run.docsSync = docsSync.report
  run.artifacts = {
    runJson: toRepoPath(rootDir, resolve(runDir, 'run.json')),
    docsSync: toRepoPath(rootDir, docsSync.markdownPath),
    docsSyncJson: toRepoPath(rootDir, docsSync.jsonPath),
  }
  const summaryPath = writeSummary(run, runDir)
  const htmlPath = writeHtml(run, runDir)
  run.artifacts = {
    ...run.artifacts,
    summary: toRepoPath(rootDir, summaryPath),
    html: toRepoPath(rootDir, htmlPath),
  }
  writeJsonFile(resolve(runDir, 'run.json'), run)
}

function findLatestRunDir(rootDir, artifactRoot) {
  const runsRoot = resolve(rootDir, artifactRoot)
  if (!existsSync(runsRoot)) return null

  const candidates = readdirSync(runsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => resolve(runsRoot, entry.name))
    .sort()

  return candidates.at(-1) ?? null
}

export {
  DefaultStatus,
  collectChangedFiles,
  createRunId,
  attachSuiteDiagnostic,
  buildRunQualityAssessment,
  buildLatestRunPointer,
  ensureDir,
  findLatestRunDir,
  findProjectRoot,
  formatDuration,
  loadQualityConfig,
  normalizePath,
  parseQualityArgs,
  printHelp,
  safeFileStem,
  selectQualitySuites,
  summarizeJUnitReport,
  toRepoPath,
  writeLatestRunPointer,
  writeJsonFile,
  writeRunArtifacts,
}
