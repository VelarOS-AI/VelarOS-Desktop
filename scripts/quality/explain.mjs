import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
  writeJsonFile,
} from './common.mjs'

const DefaultLogTailChars = 6_000

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function readTextFileIfExists(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf-8') : ''
}

function tailText(text, maxChars = DefaultLogTailChars) {
  if (text.length <= maxChars) return text.trim()
  return text.slice(-maxChars).trim()
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return 'unknown'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function resolveRunJsonPath(rootDir, artifactRoot, options) {
  if (options.file) return resolve(rootDir, options.file)
  if (options.runId) return resolve(rootDir, artifactRoot, options.runId, 'run.json')

  const latestPath = resolve(rootDir, artifactRoot, 'latest.json')
  if (!existsSync(latestPath)) return null

  const latest = readJsonFile(latestPath)
  return latest.runJsonPath ? resolve(rootDir, latest.runJsonPath) : null
}

function buildLogExcerpts(rootDir, run, includeAllLogs) {
  const suites = includeAllLogs
    ? run.suites
    : run.suites.filter((suite) => suite.status !== 'passed')

  return suites
    .filter((suite) => suite.logPath)
    .map((suite) => {
      const logPath = resolve(rootDir, suite.logPath)
      return {
        suiteId: suite.id,
        logPath: suite.logPath,
        excerpt: tailText(readTextFileIfExists(logPath)),
      }
    })
    .filter((entry) => entry.excerpt)
}

function buildBrief(rootDir, run, options) {
  const assessment = run.qualityAssessment ?? {
    status: run.status,
    primaryFailureCategory: null,
    failedSuiteCount: 0,
    skippedSuiteCount: 0,
    failureCategories: {},
    failedSuites: [],
    skippedSuites: [],
    nextActions: [],
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    runId: run.runId,
    status: run.status,
    mode: run.mode,
    riskLevel: run.selection?.riskLevel ?? null,
    durationMs: run.durationMs,
    changedFiles: run.selection?.changedFiles ?? [],
    affectedDomains: run.selection?.affectedDomains ?? [],
    requiredSuites: run.selection?.requiredSuites ?? [],
    skippedSuites: run.selection?.skippedSuites ?? [],
    documentationCandidates: run.selection?.documentationCandidates ?? [],
    docsSync: run.docsSync ?? null,
    testSummary: run.testSummary ?? null,
    qualityAssessment: assessment,
    suites: run.suites.map((suite) => ({
      id: suite.id,
      title: suite.title,
      domain: suite.domain,
      tier: suite.tier,
      status: suite.status,
      failureCategory: suite.failureCategory,
      summary: suite.diagnostic?.summary ?? null,
      nextActions: suite.nextActions ?? [],
      logPath: suite.logPath,
      reports: suite.reports ?? [],
      durationMs: suite.durationMs,
      reasons: suite.reasons ?? [],
    })),
    artifacts: run.artifacts ?? {},
    logExcerpts: buildLogExcerpts(rootDir, run, options.allLogs),
  }
}

function markdownList(items, fallback = '- none') {
  return items.length ? items.map((item) => `- ${item}`).join('\n') : fallback
}

function renderMarkdownBrief(brief) {
  const lines = [
    `# Quality Brief ${brief.runId}`,
    '',
    `- Status: ${brief.status}`,
    `- Mode: ${brief.mode ?? 'unknown'}`,
    `- Risk: ${brief.riskLevel ?? 'unknown'}`,
    `- Duration: ${formatDuration(brief.durationMs)}`,
    `- Required suites: ${brief.requiredSuites.length ? brief.requiredSuites.join(', ') : 'none'}`,
  ]

  if (brief.testSummary) {
    lines.push(
      `- Tests: ${brief.testSummary.tests}, failures: ${brief.testSummary.failures}, errors: ${brief.testSummary.errors}, skipped: ${brief.testSummary.skipped}`
    )
  }

  if (brief.qualityAssessment.primaryFailureCategory) {
    lines.push(`- Primary failure category: ${brief.qualityAssessment.primaryFailureCategory}`)
  }

  lines.push(
    '',
    '## Next Actions',
    '',
    markdownList(brief.qualityAssessment.nextActions ?? []),
    '',
    '## Suites',
    '',
    '| Suite | Status | Category | Summary |',
    '| --- | --- | --- | --- |',
    ...brief.suites.map(
      (suite) =>
        `| ${suite.id} | ${suite.status} | ${suite.failureCategory ?? ''} | ${(suite.summary ?? '').replaceAll('|', '\\|')} |`
    ),
    '',
    '## Changed Files',
    '',
    markdownList(brief.changedFiles),
    '',
    '## Documentation Candidates',
    '',
    markdownList(brief.documentationCandidates)
  )

  if (brief.docsSync) {
    lines.push(
      '',
      '## Docs Sync',
      '',
      `- Status: ${brief.docsSync.status}`,
      `- Pending review: ${
        brief.docsSync.pendingDocs?.length ? brief.docsSync.pendingDocs.join(', ') : 'none'
      }`
    )
  }

  if (brief.qualityAssessment.failedSuites?.length) {
    lines.push('', '## Failed Suites', '')
    for (const suite of brief.qualityAssessment.failedSuites) {
      lines.push(`- ${suite.id} [${suite.failureCategory}]: ${suite.summary}`)
      if (suite.logPath) lines.push(`  - log: ${suite.logPath}`)
      for (const testCase of suite.failedTestCases ?? []) {
        const location = testCase.file ? `${testCase.file}${testCase.line ? `:${testCase.line}` : ''}` : 'unknown'
        lines.push(`  - ${testCase.name} (${location})`)
      }
    }
  }

  if (brief.logExcerpts.length) {
    lines.push('', '## Log Excerpts')
    for (const entry of brief.logExcerpts) {
      lines.push('', `### ${entry.suiteId}`, '', `Log: ${entry.logPath}`, '', '```text', entry.excerpt, '```')
    }
  }

  lines.push(
    '',
    '## Artifacts',
    '',
    `- runJson: ${brief.artifacts.runJson ?? 'none'}`,
    `- summary: ${brief.artifacts.summary ?? 'none'}`,
    `- html: ${brief.artifacts.html ?? 'none'}`,
    `- docsSync: ${brief.artifacts.docsSync ?? 'none'}`,
    `- docsSyncJson: ${brief.artifacts.docsSyncJson ?? 'none'}`
  )

  return `${lines.join('\n')}\n`
}

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('explain.mjs')
  console.info('  --file <path>    Read a specific run.json file.')
  console.info('  --run-id <id>    Read a specific run id from the artifact root.')
  console.info('  --output <path>  Write the brief to a file.')
  console.info('  --all-logs       Include tail excerpts for passed suite logs too.')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const runJsonPath = resolveRunJsonPath(rootDir, config.artifactRoot, options)

if (!runJsonPath || !existsSync(runJsonPath)) {
  throw new Error('No quality run found. Run "node scripts/quality/run.mjs --changed" first.')
}

const run = readJsonFile(runJsonPath)
const brief = buildBrief(rootDir, run, options)

if (options.json) {
  const json = JSON.stringify(brief, null, 2)
  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), brief)
  } else {
    console.info(json)
  }
} else {
  const markdown = renderMarkdownBrief(brief)
  if (options.output) {
    const outputPath = resolve(rootDir, options.output)
    writeFileSync(outputPath, markdown)
  } else {
    console.info(markdown)
  }
}
