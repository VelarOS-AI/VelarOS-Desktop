#!/usr/bin/env bun
// 用途:离线跑 agent 工具执行矩阵(velaros.agentToolExecutionMatrix 产物),审计工具执行面。

import * as path from 'node:path'

const Kind = 'velaros.agentToolExecutionMatrix'

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    failOnIssues: argv.includes('--fail-on-issues'),
    help: argv.includes('--help') || argv.includes('-h'),
  }
}

function printHelp() {
  process.stdout.write(
    [
      'VelarOS agent tool execution matrix',
      '',
      'Usage:',
      '  bun --conditions=source tools/tool-execution-matrix.mjs [--json] [--fail-on-issues]',
      '',
      'Options:',
      '  --json            Print a JSON envelope.',
      '  --fail-on-issues  Exit 1 when a matrix check fails.',
      '',
    ].join('\n')
  )
}

function installLogStub() {
  if (globalThis.Log) return
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  })
}

function createModelToolContext(activeCategories, cwd) {
  return {
    abortSignal: new AbortController().signal,
    log: globalThis.Log.tag('AgentToolExecutionMatrix'),
    grantedPermissions: new Set(),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    getEnabledToolCategories: () => activeCategories,
    listToolCategories: () => [],
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    codingSession: {
      hasToolCategoryAccess: (categoryId) => activeCategories.includes(categoryId),
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: (categoryId) => activeCategories.includes(categoryId),
      hasPromptFeatureAccess: () => true,
      getToolSurfaceProfile: () => 'guided',
      getBudgetOverrideToolNames: () => [],
      recordToolResult: () => undefined,
      recordToolCallResult: () => undefined,
      recordToolCallFailure: () => undefined,
      enableToolCategories: (categories) => categories,
      disableToolCategories: (categories) => categories,
      getEnabledToolCategories: () => activeCategories,
      recordVerificationPlanResult: () => undefined,
      recordVerificationFailure: () => undefined,
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
      }),
    },
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    browser: {
      isActive: () => false,
      getContext: () => null,
    },
    system: {
      listWorkspaceRoots: () => [
        {
          path: cwd,
          active: true,
          exists: true,
          removable: false,
          source: 'project',
        },
      ],
    },
    workspace: {},
    memory: {},
    knowledge: {},
    governance: {},
    activeContext: {},
    conversation: {},
  }
}

async function collectModelSurface(cwd) {
  const [
    { BuiltinProvider },
    { ToolCollectionsByCategory },
    { ToolRegistry },
  ] = await Promise.all([
    import('../apps/desktop/src/main/tools/BuiltinProvider.ts'),
    import('../apps/desktop/src/main/tools/ToolCollections.ts'),
    import('../apps/desktop/src/main/tools/ToolRegistry.ts'),
  ])
  const registry = new ToolRegistry()
  registry.registerProvider(new BuiltinProvider())
  const activeCategories = Object.keys(ToolCollectionsByCategory)
  const context = createModelToolContext(activeCategories, cwd)
  const aiTools = registry.toAiTools(context, registry.names)
  const aiToolNames = Object.keys(aiTools)
  const requiredModelTools = [
    'tool_map',
    'tool_read',
    'tool_replace',
    'update_plan',
    'get_plan',
    'ws_read',
    'ws_search',
    'ws_edit',
    'ws_run_command',
    'save_memory',
    'search_memories',
  ]
  const issues = []

  for (const missingTool of requiredModelTools.filter((name) => !aiTools[name])) {
    issues.push({
      severity: 'error',
      code: 'model_surface_missing_required_tool',
      message: `${missingTool} is required in the default model-facing tool surface.`,
      toolName: missingTool,
    })
  }

  for (const [toolName, tool] of Object.entries(aiTools)) {
    if (!tool.description || !String(tool.description).trim()) {
      issues.push({
        severity: 'error',
        code: 'model_surface_missing_description',
        message: `${toolName} has an empty model-facing description.`,
        toolName,
      })
    }

    const serializedSchema = JSON.stringify(tool.inputSchema)
    if (!serializedSchema || serializedSchema === 'undefined') {
      issues.push({
        severity: 'error',
        code: 'model_surface_missing_schema',
        message: `${toolName} has no model-facing input schema.`,
        toolName,
      })
    }
    if (serializedSchema.includes('描述：描述：')) {
      issues.push({
        severity: 'warning',
        code: 'duplicated_parameter_description_prefix',
        message: `${toolName} has duplicated parameter description prefixes.`,
        toolName,
      })
    }
  }

  return {
    registeredToolCount: registry.names.length,
    modelToolCount: aiToolNames.length,
    requiredToolCount: requiredModelTools.length,
    requiredPresentCount: requiredModelTools.filter((name) => aiTools[name]).length,
    maxSchemaChars: Math.max(
      0,
      ...Object.values(aiTools).map((tool) => JSON.stringify(tool.inputSchema).length)
    ),
    tools: aiToolNames,
    issues,
  }
}

function parseJsonEnvelope(result, row) {
  try {
    return JSON.parse(result.text)
  } catch (error) {
    row.issues.push({
      severity: 'error',
      code: 'invalid_json_envelope',
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

async function runMatrixCase(testCase, cwd) {
  const startedAt = Date.now()
  const row = {
    id: testCase.id,
    kind: testCase.kind,
    namespace: testCase.namespace,
    argv: testCase.argv,
    expectedExitCode: testCase.expectedExitCode,
    exitCode: null,
    status: 'ok',
    durationMs: 0,
    issues: [],
  }

  try {
    const result = await testCase.run(testCase.argv, { cwd })
    row.exitCode = result.exitCode
    const envelope = parseJsonEnvelope(result, row)
    if (result.exitCode !== testCase.expectedExitCode) {
      row.issues.push({
        severity: 'error',
        code: 'unexpected_exit_code',
        message: `Expected exit ${testCase.expectedExitCode}, got ${result.exitCode}.`,
      })
    }
    if (envelope && testCase.expectedKind && envelope.kind !== testCase.expectedKind) {
      row.issues.push({
        severity: 'error',
        code: 'unexpected_envelope_kind',
        message: `Expected ${testCase.expectedKind}, got ${envelope.kind}.`,
      })
    }
    if (envelope && testCase.expectedErrorCode && envelope.error?.code !== testCase.expectedErrorCode) {
      row.issues.push({
        severity: 'error',
        code: 'unexpected_error_code',
        message: `Expected ${testCase.expectedErrorCode}, got ${envelope.error?.code}.`,
      })
    }
    if (envelope && testCase.validate) {
      const validationIssues = await testCase.validate(envelope)
      row.issues.push(...validationIssues)
    }
  } catch (error) {
    row.exitCode = 1
    row.issues.push({
      severity: 'error',
      code: 'case_threw',
      message: error instanceof Error ? error.stack ?? error.message : String(error),
    })
  } finally {
    row.durationMs = Date.now() - startedAt
    if (row.issues.length > 0) row.status = 'error'
  }

  return row
}

function okWhen(condition, code, message) {
  return condition
    ? []
    : [
        {
          severity: 'error',
          code,
          message,
        },
      ]
}

function expectTools(...names) {
  return (envelope) => {
    const toolNames = new Set((envelope.result?.tools ?? []).map((tool) => tool.name))
    return names.flatMap((name) =>
      okWhen(toolNames.has(name), 'missing_listed_tool', `tools list did not include ${name}.`)
    )
  }
}

function expectResult(predicate, code, message) {
  return (envelope) => okWhen(predicate(envelope.result), code, message)
}

function createMatrixCases(runners, cwd) {
  const packagePath = path.join(cwd, 'package.json')
  return [
    {
      id: 'system.tools.list',
      kind: 'list',
      namespace: 'system',
      run: runners.system,
      argv: ['tools', 'list'],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.list',
      validate: expectTools('get_system_overview', 'bash', 'ps', 'read', 'list', 'grep'),
    },
    {
      id: 'system.get_system_overview',
      kind: 'safe-call',
      namespace: 'system',
      run: runners.system,
      argv: ['tools', 'call', 'get_system_overview', '--args-json', '{"compact":true}'],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.call',
      validate: expectResult(
        (result) => result?.compact === true && typeof result?.capabilities?.canRunCommands === 'boolean',
        'unexpected_system_overview',
        'get_system_overview did not return the compact capability summary.'
      ),
    },
    {
      id: 'system.bash',
      kind: 'safe-call',
      namespace: 'system',
      run: runners.system,
      argv: [
        'tools',
        'call',
        'bash',
        '--args-json',
        '{"command":"printf velaros-tool-matrix","maxOutputChars":2000}',
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.call',
      validate: expectResult(
        (result) => result?.success === true && result?.stdout === 'velaros-tool-matrix',
        'unexpected_bash_output',
        'bash did not return the expected stdout.'
      ),
    },
    {
      id: 'system.read',
      kind: 'safe-call',
      namespace: 'system',
      run: runners.system,
      argv: [
        'tools',
        'call',
        'read',
        '--args-json',
        JSON.stringify({ path: packagePath, maxChars: 4_000 }),
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.call',
      validate: expectResult(
        (result) => typeof result?.content === 'string' && result.content.includes('velaros-desktop'),
        'unexpected_read_output',
        'read did not return package.json content.'
      ),
    },
    {
      id: 'system.list',
      kind: 'safe-call',
      namespace: 'system',
      run: runners.system,
      argv: [
        'tools',
        'call',
        'list',
        '--args-json',
        JSON.stringify({ path: cwd, limit: 30 }),
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.call',
      validate: expectResult(
        (result) => Array.isArray(result?.entries) && result.entries.some((entry) => entry.path === 'package.json'),
        'unexpected_list_output',
        'list did not include package.json.'
      ),
    },
    {
      id: 'system.grep',
      kind: 'safe-call',
      namespace: 'system',
      run: runners.system,
      argv: [
        'tools',
        'call',
        'grep',
        '--args-json',
        JSON.stringify({ path: packagePath, pattern: 'scripts:run', limit: 10 }),
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.system.tools.call',
      validate: expectResult(
        (result) => Array.isArray(result?.matches) && result.matches.length > 0,
        'unexpected_grep_output',
        'grep did not find scripts:run in package.json.'
      ),
    },
    {
      id: 'workspace.tools.list',
      kind: 'list',
      namespace: 'workspace',
      run: runners.workspace,
      argv: ['tools', 'list'],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.list',
      validate: expectTools('ws_status', 'ws_read', 'ws_search', 'ws_list_files', 'ws_file_stat'),
    },
    {
      id: 'workspace.ws_status',
      kind: 'safe-call',
      namespace: 'workspace',
      run: runners.workspace,
      argv: ['tools', 'call', 'ws_status'],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.call',
      validate: expectResult(
        (result) => path.resolve(result?.root ?? '') === cwd,
        'unexpected_workspace_status',
        'ws_status did not report the current workspace root.'
      ),
    },
    {
      id: 'workspace.ws_file_stat',
      kind: 'safe-call',
      namespace: 'workspace',
      run: runners.workspace,
      argv: ['tools', 'call', 'ws_file_stat', '--args-json', '{"path":"package.json"}'],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.call',
      validate: expectResult(
        (result) => result?.path === 'package.json' && result?.kind === 'file',
        'unexpected_file_stat',
        'ws_file_stat did not return package.json file metadata.'
      ),
    },
    {
      id: 'workspace.ws_read',
      kind: 'safe-call',
      namespace: 'workspace',
      run: runners.workspace,
      argv: [
        'tools',
        'call',
        'ws_read',
        '--args-json',
        '{"paths":["package.json"],"maxBytes":4000}',
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.call',
      validate: expectResult(
        (result) => result?.files?.[0]?.content?.includes('velaros-desktop'),
        'unexpected_ws_read_output',
        'ws_read did not return package.json content.'
      ),
    },
    {
      id: 'workspace.ws_search',
      kind: 'safe-call',
      namespace: 'workspace',
      run: runners.workspace,
      argv: [
        'tools',
        'call',
        'ws_search',
        '--args-json',
        '{"query":"velaros-desktop","root":".","maxResults":100}',
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.call',
      validate: expectResult(
        (result) =>
          Array.isArray(result?.hits) && result.hits.some((hit) => hit.path.endsWith('package.json')),
        'unexpected_ws_search_output',
        'ws_search did not find velaros-desktop in package.json.'
      ),
    },
    {
      id: 'workspace.ws_list_files',
      kind: 'safe-call',
      namespace: 'workspace',
      run: runners.workspace,
      argv: [
        'tools',
        'call',
        'ws_list_files',
        '--args-json',
        '{"path":"scripts/tools","recursive":false,"maxFiles":30}',
      ],
      expectedExitCode: 0,
      expectedKind: 'velaros.workspaceCli.tools.call',
      validate: expectResult(
        (result) =>
          Array.isArray(result) && result.some((entry) => entry.path === 'scripts/tools/tool-catalog-audit.mjs'),
        'unexpected_ws_list_files_output',
        'ws_list_files did not include scripts/tools/tool-catalog-audit.mjs.'
      ),
    },
    {
      id: 'memory.tools.list',
      kind: 'list',
      namespace: 'memory',
      run: runners.memory,
      argv: ['tools', 'list'],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.memory.tools.list',
      validate: expectTools('save_memory', 'search_memories'),
    },
    {
      id: 'memory.search_memories',
      kind: 'host-required',
      namespace: 'memory',
      run: runners.memory,
      argv: ['tools', 'call', 'search_memories'],
      expectedExitCode: 1,
      expectedErrorCode: 'HOST_CAPABILITY_REQUIRED',
    },
    {
      id: 'knowledge.tools.list',
      kind: 'list',
      namespace: 'knowledge',
      run: runners.knowledge,
      argv: ['tools', 'list'],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.knowledge.tools.list',
      validate: expectTools(
        'get_knowledge_diagnostics',
        'sync_knowledge_workspace',
        'search_knowledge'
      ),
    },
    {
      id: 'knowledge.search_knowledge',
      kind: 'host-required',
      namespace: 'knowledge',
      run: runners.knowledge,
      argv: ['tools', 'call', 'search_knowledge'],
      expectedExitCode: 1,
      expectedErrorCode: 'HOST_CAPABILITY_REQUIRED',
    },
    {
      id: 'office.tools.list',
      kind: 'list',
      namespace: 'office',
      run: runners.office,
      argv: ['tools', 'list'],
      expectedExitCode: 0,
      expectedKind: 'velaros.cli.office.tools.list',
      validate: expectTools('create_word_document', 'preview_office_document', 'convert_document_to_markdown'),
    },
    {
      id: 'office.preview_office_document',
      kind: 'host-required',
      namespace: 'office',
      run: runners.office,
      argv: [
        'tools',
        'call',
        'preview_office_document',
        '--args-json',
        '{"inputPath":"missing.docx"}',
      ],
      expectedExitCode: 1,
      expectedErrorCode: 'HOST_CAPABILITY_REQUIRED',
    },
  ]
}

function formatText(envelope) {
  const lines = [
    `model tools: ${envelope.result.modelSurface.modelToolCount}/${envelope.result.modelSurface.registeredToolCount}`,
    `matrix cases: ${envelope.result.caseSummary.ok}/${envelope.result.caseSummary.total} ok`,
    `issues: ${envelope.result.issueCount}`,
  ]

  for (const row of envelope.result.cases) {
    const suffix = row.issues.length
      ? ` issues:${row.issues.map((issue) => issue.code).join(',')}`
      : ''
    lines.push(`${row.id} [${row.kind}] exit:${row.exitCode} ${row.status}${suffix}`)
  }

  return `${lines.join('\n')}\n`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return 0
  }

  installLogStub()
  const cwd = path.resolve(process.cwd())
  const [
    { runKnowledgeCli },
    { runMemoryCli },
    { runOfficeToolsCli },
    { runSystemToolsCli },
    { runWorkspaceCli },
  ] = await Promise.all([
    import('@velaros-ai/memory/knowledge/cli'),
    import('@velaros-ai/memory/cli'),
    // kernel 簇独立发布后经 registry 安装的 dist 门面导入，不再走其它仓的 src 深路径。
    import('@velaros-ai/office-tools/cli'),
    import('@velaros-ai/system-tools/cli'),
    import('@velaros-ai/workspace/cli'),
  ])
  const runners = {
    knowledge: runKnowledgeCli,
    memory: runMemoryCli,
    office: runOfficeToolsCli,
    system: runSystemToolsCli,
    workspace: runWorkspaceCli,
  }
  const modelSurface = await collectModelSurface(cwd)
  const cases = []
  for (const testCase of createMatrixCases(runners, cwd)) {
    cases.push(await runMatrixCase(testCase, cwd))
  }
  const allIssues = [
    ...modelSurface.issues,
    ...cases.flatMap((row) =>
      row.issues.map((issue) => ({
        ...issue,
        caseId: row.id,
      }))
    ),
  ]
  const envelope = {
    schemaVersion: 1,
    kind: Kind,
    status: allIssues.some((issue) => issue.severity === 'error') ? 'error' : 'ok',
    result: {
      cwd,
      browserVerification: 'skipped',
      modelSurface,
      caseSummary: {
        total: cases.length,
        ok: cases.filter((row) => row.status === 'ok').length,
        failed: cases.filter((row) => row.status !== 'ok').length,
      },
      issueCount: allIssues.length,
      issues: allIssues,
      cases,
    },
  }

  process.stdout.write(options.json ? `${JSON.stringify(envelope, null, 2)}\n` : formatText(envelope))
  return options.failOnIssues && allIssues.length ? 1 : 0
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
