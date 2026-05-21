import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  findProjectRoot,
  loadQualityConfig,
  parseQualityArgs,
  printHelp,
  writeJsonFile,
} from './common.mjs'

const AllowedModes = new Set(['analyze', 'edit', 'verify', 'repair', 'full-loop'])
const AllowedQualityPolicies = new Set(['changed', 'focused', 'full'])

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function resolveRunJsonPath(rootDir, artifactRoot, options) {
  if (options.file) return resolve(rootDir, options.file)
  if (options.runId) return resolve(rootDir, artifactRoot, options.runId, 'run.json')

  const latestPath = resolve(rootDir, artifactRoot, 'latest.json')
  if (!existsSync(latestPath)) return null

  const latest = readJsonFile(latestPath)
  return latest.runJsonPath ? resolve(rootDir, latest.runJsonPath) : null
}

function inferMode(run, options) {
  if (options.taskMode) {
    if (!AllowedModes.has(options.taskMode)) {
      throw new Error(`Invalid --mode ${options.taskMode}. Expected one of ${[...AllowedModes].join(', ')}.`)
    }
    return options.taskMode
  }

  if (run.status === 'failed') return 'repair'
  if (run.qualityAssessment?.skippedSuiteCount > 0) return 'verify'
  return 'verify'
}

function inferQualityPolicy(run, options) {
  if (options.qualityPolicy) {
    if (!AllowedQualityPolicies.has(options.qualityPolicy)) {
      throw new Error(
        `Invalid --quality-policy ${options.qualityPolicy}. Expected one of ${[...AllowedQualityPolicies].join(', ')}.`
      )
    }
    return options.qualityPolicy
  }

  return run.status === 'failed' ? 'focused' : 'changed'
}

function inferObjective(run, mode, options) {
  if (options.objective) return options.objective

  const assessment = run.qualityAssessment
  if (run.status === 'failed') {
    const failedSuites = assessment?.failedSuites?.map((suite) => suite.id).join(', ') || 'unknown suites'
    const category = assessment?.primaryFailureCategory ?? 'unknown'
    return `Repair latest VelarOS quality run ${run.runId}: fix ${category} failure(s) in ${failedSuites}, then rerun the relevant suite and node scripts/quality/run.mjs --changed.`
  }

  if (mode === 'verify') {
    return `Verify latest VelarOS changes from quality run ${run.runId}: review selected suites, documentation candidates, and confirm the next safe self-iteration step.`
  }

  return `Continue VelarOS self-iteration from quality run ${run.runId} with a focused, evidence-backed change.`
}

function inferRequiredEvidence(run) {
  const evidence = new Set(['diff', 'tests', 'docs'])
  const domains = new Set(run.selection?.affectedDomains ?? [])
  const suiteIds = new Set(run.selection?.requiredSuites ?? [])

  if (
    domains.has('frontend') ||
    domains.has('browser-runtime') ||
    suiteIds.has('test:renderer') ||
    suiteIds.has('component-library')
  ) {
    evidence.add('runtime')
  }

  if (domains.has('self-iteration') || suiteIds.has('test:self-iteration')) {
    evidence.add('runtime')
    evidence.add('target-chat')
    evidence.add('screenshot')
  }

  return [...evidence]
}

function safeMaxRounds(value, fallback) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

function buildDefaultSupervisorProfiles(maxRounds) {
  return {
    executionProfile: {
      agentMode: 'solo',
      thinkingDepth: 'balanced',
      maxRounds,
    },
    pluginProfile: {
      enabledPluginIds: [],
      disabledPluginIds: [],
      pluginConfigRefs: [],
      allowInactivePluginSuggestions: true,
    },
    permissionProfile: {
      approvalMode: 'low-risk-auto',
      allowHighRiskTools: false,
      allowDestructiveGit: false,
      allowOutsideWorkspaceWrite: false,
      requireHumanConfirmationFor: ['full-access', 'plugin-enable'],
    },
    supervisorProfile: {
      loopMode: 'observe-only',
      maxSupervisorTurns: 6,
      stopOnFirstFailure: true,
      appendStrategy: 'on-blocker',
    },
  }
}

function buildTaskTemplate(rootDir, run, options) {
  const mode = inferMode(run, options)
  const qualityPolicy = inferQualityPolicy(run, options)
  const objective = inferObjective(run, mode, options)
  const maxRounds = safeMaxRounds(options.maxRounds, run.status === 'failed' ? 2 : 1)

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskTemplate',
    generatedAt: new Date().toISOString(),
    source: {
      type: 'quality-run',
      qualityRunId: run.runId,
      status: run.status,
      runJsonPath: run.artifacts?.runJson ?? null,
      summaryPath: run.artifacts?.summary ?? null,
      htmlPath: run.artifacts?.html ?? null,
      statusCommand: 'node scripts/quality/status.mjs --json',
      briefCommand: 'node scripts/quality/explain.mjs',
      verifyCommand: 'node scripts/quality/run.mjs --changed',
    },
    request: {
      objective,
      mode,
      workspaceRoot: rootDir,
      ...(options.targetBranch ? { targetBranch: options.targetBranch } : {}),
      maxRounds,
      qualityPolicy,
      allowPromotion: options.allowPromotion,
      requiredEvidence: inferRequiredEvidence(run),
      ...buildDefaultSupervisorProfiles(maxRounds),
    },
    qualityContext: {
      riskLevel: run.selection?.riskLevel ?? null,
      affectedDomains: run.selection?.affectedDomains ?? [],
      changedFiles: run.selection?.changedFiles ?? [],
      requiredSuites: run.selection?.requiredSuites ?? [],
      documentationCandidates: run.selection?.documentationCandidates ?? [],
      testSummary: run.testSummary ?? null,
      qualityAssessment: run.qualityAssessment ?? null,
      suites: run.suites.map((suite) => ({
        id: suite.id,
        title: suite.title,
        status: suite.status,
        failureCategory: suite.failureCategory,
        summary: suite.diagnostic?.summary ?? null,
        nextActions: suite.nextActions ?? [],
        logPath: suite.logPath,
        reports: suite.reports ?? [],
      })),
    },
    guardrails: [
      'Run in an isolated self-iteration worktree before promotion.',
      'Do not promote automatically unless allowPromotion is true and the quality gate passes.',
      'Read docs/harness/ai-dev-quality-pipeline.md and docs/modules/testing.md before changing the quality pipeline.',
      'Use qualityAssessment.nextActions as the first repair path when the source run failed.',
      'Rerun the relevant focused suite before rerunning node scripts/quality/run.mjs --changed.',
    ],
  }
}

const rootDir = findProjectRoot()
const options = parseQualityArgs(process.argv.slice(2))

if (options.help) {
  printHelp('task-template.mjs')
  console.info('  --objective <text>         Override the generated task objective.')
  console.info('  --mode <mode>              analyze | edit | verify | repair | full-loop.')
  console.info('  --max-rounds <n>           Override max self-iteration rounds.')
  console.info('  --quality-policy <policy>  changed | focused | full.')
  console.info('  --target-branch <branch>   Optional target branch hint.')
  console.info('  --allow-promotion          Allow the future gateway to promote when gates pass.')
  console.info('  --output <path>            Write JSON template to a file.')
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)
const runJsonPath = resolveRunJsonPath(rootDir, config.artifactRoot, options)

if (!runJsonPath || !existsSync(runJsonPath)) {
  throw new Error('No quality run found. Run "node scripts/quality/run.mjs --changed" first.')
}

const run = readJsonFile(runJsonPath)
const template = buildTaskTemplate(rootDir, run, options)

if (options.output) {
  writeJsonFile(resolve(rootDir, options.output), template)
} else {
  console.info(JSON.stringify(template, null, 2))
}
