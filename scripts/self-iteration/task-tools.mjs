import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, writeJsonFile } from '../quality/common.mjs'

import {
  appendMessage,
  observeTask,
  probeTool,
  provideApproval,
  promoteOrHandoff,
  readHttpJson,
  recordSupervisorTurn,
  repairTask,
  resolveGatewayUrl,
  runQuality,
  setExecutionProfile,
  setPermissionProfile,
  setPluginProfile,
  statusTask,
  supervisorEvents,
  superviseLoopTask,
  superviseTask,
  submitTaskPayload,
} from './task-client.mjs'
import { schemaForType } from './task-schema.mjs'

const ToolManifestKind = 'velaros.selfIterationSupervisorToolManifest'
const ToolCallKind = 'velaros.selfIterationSupervisorToolCall'

const ToolNames = {
  health: 'velaros_self_iteration_health',
  submitTask: 'velaros_self_iteration_submit_task',
  statusTask: 'velaros_self_iteration_status_task',
  watchTask: 'velaros_self_iteration_watch_task',
  observeTask: 'velaros_self_iteration_observe_task',
  supervisorEvents: 'velaros_self_iteration_supervisor_events',
  superviseTask: 'velaros_self_iteration_supervise_task',
  superviseLoop: 'velaros_self_iteration_supervise_loop',
  appendMessage: 'velaros_self_iteration_append_message',
  probeTool: 'velaros_self_iteration_probe_tool',
  provideApproval: 'velaros_self_iteration_provide_approval',
  recordSupervisorTurn: 'velaros_self_iteration_record_supervisor_turn',
  runQuality: 'velaros_self_iteration_run_quality',
  promoteOrHandoff: 'velaros_self_iteration_promote_or_handoff',
  setExecutionProfile: 'velaros_self_iteration_set_execution_profile',
  setPermissionProfile: 'velaros_self_iteration_set_permission_profile',
  setPluginProfile: 'velaros_self_iteration_set_plugin_profile',
  repairTask: 'velaros_self_iteration_repair_task',
  abortRun: 'velaros_self_iteration_abort_run',
}

function parseArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  const options = {
    command,
    help: command === 'help',
    input: null,
    json: false,
    name: null,
    output: null,
  }

  const startIndex = command === 'help' ? 0 : 1
  for (let index = startIndex; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--name') {
      options.name = argv[++index]
    } else if (arg.startsWith('--name=')) {
      options.name = arg.slice('--name='.length)
    } else if (arg === '--input') {
      options.input = argv[++index]
    } else if (arg.startsWith('--input=')) {
      options.input = arg.slice('--input='.length)
    } else if (arg === '--output') {
      options.output = argv[++index]
    } else if (arg.startsWith('--output=')) {
      options.output = arg.slice('--output='.length)
    } else {
      throw new Error(`Unknown self-iteration task-tools argument: ${arg}`)
    }
  }

  return options
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/self-iteration/task-tools.mjs list [--json]')
  console.info('  node scripts/self-iteration/task-tools.mjs call --name <tool-name> [--input <json-file|-] [--json]')
  console.info('')
  console.info('Tools:')
  for (const name of Object.values(ToolNames)) {
    console.info(`  ${name}`)
  }
}

const RequestProfileDefinitionsByProperty = {
  executionProfile: 'SelfIterationTaskExecutionProfile',
  pluginProfile: 'SelfIterationTaskPluginProfile',
  permissionProfile: 'SelfIterationTaskPermissionProfile',
  supervisorProfile: 'SelfIterationTaskSupervisorProfile',
}

function compactSchemaForToolInput(schema, inlineDefinitionByProperty = {}) {
  const compact = JSON.parse(JSON.stringify(schema))
  const defs = compact.$defs ?? {}

  for (const [property, definitionName] of Object.entries(inlineDefinitionByProperty)) {
    if (compact.properties?.[property] && defs[definitionName]) {
      compact.properties[property] = defs[definitionName]
    }
  }

  delete compact.$id
  delete compact.$schema
  delete compact.$defs
  return compact
}

function gatewayProperties() {
  return {
    gateway: {
      type: 'string',
      enum: ['app', 'standalone'],
      default: 'app',
      description: 'app uses the VelarOS app-local gateway; standalone uses artifact-only task-server.',
    },
    url: {
      type: 'string',
      description: 'Optional gateway URL override.',
    },
    requestTimeoutMs: {
      type: 'integer',
      minimum: 1,
      default: 120_000,
    },
  }
}

function pollProperties() {
  return {
    poll: {
      type: 'boolean',
      default: false,
    },
    intervalMs: {
      type: 'integer',
      minimum: 1,
      default: 1_000,
    },
    maxIntervalMs: {
      type: 'integer',
      minimum: 1,
      default: 5_000,
    },
    pollTimeoutMs: {
      type: 'integer',
      minimum: 1,
      default: 600_000,
    },
  }
}

function supervisorLoopProperties() {
  return {
    act: {
      type: 'boolean',
      default: false,
      description:
        'When true, perform the safe automatic action allowed by loopPolicy. The first supported action is repair-task.',
    },
    recordTurn: {
      type: 'boolean',
      default: true,
      description:
        'When true, record the observe-decision-act turn to the internal run ledger.',
    },
    loopTurnLimit: {
      type: 'integer',
      minimum: 1,
      default: 3,
      description:
        'Maximum number of external supervisor loop turns for supervise_loop. Ignored by one-shot supervise_task.',
    },
  }
}

function supervisorLoopVerificationProperties() {
  const properties = { ...qualityProperties() }
  delete properties.workspaceRoot
  delete properties.taskId
  delete properties.requestedBy
  return {
    verifyAfterAction: {
      type: 'boolean',
      default: false,
      description:
        'When true, run the modular quality pipeline after each automatic repair action and attach the result to the external supervisor evaluation.',
    },
    ...properties,
  }
}

function taskLocatorProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
      description: 'Omit when latest=true to read the latest task for the workspace.',
    },
    latest: {
      type: 'boolean',
      default: false,
    },
  }
}

function appendMessageProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    message: {
      type: 'string',
      minLength: 1,
      description:
        'Supervisor-visible message to append to the internal AI run ledger for the next control turn.',
    },
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function approvalProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    decision: {
      type: 'string',
      enum: ['approved', 'denied'],
    },
    riskLevel: {
      type: 'string',
      enum: ['low', 'high'],
      default: 'low',
    },
    approvalId: {
      type: 'string',
      description: 'Optional id of the pending permission request being approved or denied.',
    },
    target: {
      type: 'string',
      description: 'Optional tool, operation, or capability target for the approval.',
    },
    reason: {
      type: 'string',
      description: 'Short auditable reason shown to the supervisor lane and run ledger.',
    },
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function supervisorTurnProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    observed: {
      type: 'string',
      minLength: 1,
      description: 'What the external AI observed from status, ledger, page state, tests, or logs.',
    },
    decision: {
      type: 'string',
      minLength: 1,
      description: 'The external AI supervisor decision for this observe-decision-act turn.',
    },
    actionSummary: {
      type: 'string',
      minLength: 1,
      description: 'Optional summary of the command, message, approval, repair, or test action taken.',
    },
    reasonSummary: {
      type: 'string',
      minLength: 1,
      description: 'Optional short rationale for why this action was chosen.',
    },
    result: {
      type: 'string',
      minLength: 1,
      description: 'Optional outcome summary after the external action completes.',
    },
    nextWatch: {
      type: 'string',
      minLength: 1,
      description: 'Optional next condition or signal the external supervisor should watch.',
    },
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function qualityProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    suiteIds: {
      type: 'array',
      items: {
        type: 'string',
        minLength: 1,
      },
      default: [],
      description: 'Optional focused quality suite ids. Omit to use changed-file selection.',
    },
    qualityRunId: {
      type: 'string',
      description: 'Optional quality run id. The client generates one when omitted.',
    },
    qualityPolicy: {
      type: 'string',
      enum: ['changed', 'focused', 'full'],
      description: 'Optional policy hint passed through to scripts/quality/run.mjs.',
    },
    qualityMode: {
      type: 'string',
      enum: ['changed', 'all'],
      default: 'changed',
    },
    baseRef: {
      type: 'string',
      description: 'Optional git base ref for changed-file selection.',
    },
    bail: {
      type: 'boolean',
      default: false,
    },
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function promotionProperties() {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    decision: {
      type: 'string',
      enum: ['promote', 'handoff', 'reject'],
      description:
        'promote executes the app-controlled worktree promotion only after task allowPromotion and passed status checks; handoff/reject record a ledger decision only.',
    },
    reason: {
      type: 'string',
      minLength: 1,
      description: 'Short auditable reason shown in the supervisor lane and run ledger.',
    },
    commitMessage: {
      type: 'string',
      minLength: 1,
      description: 'Optional commit message used only when decision=promote.',
    },
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function profileControlProperties(profileSchema) {
  return {
    workspaceRoot: {
      type: 'string',
      minLength: 1,
    },
    taskId: {
      type: 'string',
      minLength: 1,
    },
    profile: profileSchema,
    requestedBy: {
      type: 'string',
      default: 'external-ai',
    },
  }
}

function profileOverrideProperties(taskRequestSchema) {
  return {
    executionProfile: taskRequestSchema.properties.executionProfile,
    pluginProfile: taskRequestSchema.properties.pluginProfile,
    permissionProfile: taskRequestSchema.properties.permissionProfile,
    supervisorProfile: taskRequestSchema.properties.supervisorProfile,
  }
}

function buildManifest(generatedAt = new Date().toISOString()) {
  const rawTaskRequestSchema = schemaForType('request')
  const taskRequestSchema = compactSchemaForToolInput(rawTaskRequestSchema, RequestProfileDefinitionsByProperty)
  const executionProfileSchema = taskRequestSchema.properties.executionProfile
  const permissionProfileSchema = taskRequestSchema.properties.permissionProfile
  const pluginProfileSchema = taskRequestSchema.properties.pluginProfile
  const abortRequestSchema = compactSchemaForToolInput(schemaForType('abort-request'))

  return {
    schemaVersion: 1,
    kind: ToolManifestKind,
    generatedAt,
    protocol: {
      style: 'mcp-tools-list',
      note:
        'This is a thin external-AI tool surface over the app-local self-iteration gateway. It does not let the internal AI self-schedule.',
    },
    transport: {
      localCli: {
        command:
          'node scripts/self-iteration/task-tools.mjs call --name <tool-name> --input <json-file> --json',
      },
      appHttpDefaultUrl: 'http://127.0.0.1:8788',
      standaloneHttpDefaultUrl: 'http://127.0.0.1:8787',
    },
    tools: [
      {
        name: ToolNames.health,
        description: 'Read gateway health and route metadata.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: gatewayProperties(),
        },
      },
      {
        name: ToolNames.submitTask,
        description:
          'Submit a supervised task for the VelarOS internal AI product runtime and optionally overlay one-shot execution/plugin/permission/supervisor profiles.',
        inputSchema: {
          type: 'object',
          required: ['request'],
          additionalProperties: false,
          properties: {
            request: taskRequestSchema,
            ...profileOverrideProperties(taskRequestSchema),
            ...gatewayProperties(),
            ...pollProperties(),
          },
        },
      },
      {
        name: ToolNames.statusTask,
        description: 'Read the unified task status envelope for one workspace task.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.watchTask,
        description: 'Poll task status until the external supervisor decision becomes terminal.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...gatewayProperties(),
            ...pollProperties(),
          },
        },
      },
      {
        name: ToolNames.observeTask,
        description:
          'Join task status with internal run ledger events so an external AI can inspect the internal AI execution chain.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...gatewayProperties(),
            afterEventCreatedAt: {
              type: 'integer',
              minimum: 0,
            },
            eventLimit: {
              type: 'integer',
              minimum: 1,
            },
            runLimit: {
              type: 'integer',
              minimum: 1,
            },
          },
        },
      },
      {
        name: ToolNames.supervisorEvents,
        description:
          'Read the dedicated external-supervisor event stream for one task, including only auditable supervisor controls plus the underlying event tail.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...gatewayProperties(),
            afterEventCreatedAt: {
              type: 'integer',
              minimum: 0,
            },
            eventLimit: {
              type: 'integer',
              minimum: 1,
            },
            runLimit: {
              type: 'integer',
              minimum: 1,
            },
          },
        },
      },
      {
        name: ToolNames.superviseTask,
        description:
          'Run one external supervisor loop: observe the internal AI task, record an auditable supervisor turn, and optionally submit a policy-allowed repair action.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...supervisorLoopProperties(),
            ...profileOverrideProperties(taskRequestSchema),
            ...gatewayProperties(),
            ...pollProperties(),
            afterEventCreatedAt: {
              type: 'integer',
              minimum: 0,
            },
            eventLimit: {
              type: 'integer',
              minimum: 1,
            },
            runLimit: {
              type: 'integer',
              minimum: 1,
            },
          },
        },
      },
      {
        name: ToolNames.superviseLoop,
        description:
          'Run a bounded external supervisor loop over the internal AI task, producing an ExternalSupervisorEvaluation with stop reason, issues, and next actions.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...supervisorLoopProperties(),
            ...supervisorLoopVerificationProperties(),
            ...profileOverrideProperties(taskRequestSchema),
            ...gatewayProperties(),
            ...pollProperties(),
            afterEventCreatedAt: {
              type: 'integer',
              minimum: 0,
            },
            eventLimit: {
              type: 'integer',
              minimum: 1,
            },
            runLimit: {
              type: 'integer',
              minimum: 1,
            },
          },
        },
      },
      {
        name: ToolNames.appendMessage,
        description:
          'Append an auditable external-supervisor message and deliver it to the internal AI runtime when the task runner is awaiting input.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'message'],
          additionalProperties: false,
          properties: {
            ...appendMessageProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.probeTool,
        description:
          'Directly execute one VelarOS internal tool through the same app-local ToolRegistry and session profiles the internal AI would use, so an external AI can verify tool availability, permissions, parameters, output, and blocker reasons before optimizing the internal agent.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'toolName'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            toolName: {
              type: 'string',
              minLength: 1,
            },
            args: {
              type: 'object',
              additionalProperties: true,
            },
            runId: {
              type: 'string',
            },
            sessionId: {
              type: 'string',
            },
            requestedBy: {
              type: 'string',
            },
            allowHighRisk: {
              type: 'boolean',
            },
            recordEvent: {
              type: 'boolean',
            },
            ...profileOverrideProperties(taskRequestSchema),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.provideApproval,
        description:
          'Approve or deny a pending internal AI confirmation, applying it to the runtime when the task runner is awaiting confirmation.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'decision'],
          additionalProperties: false,
          properties: {
            ...approvalProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.recordSupervisorTurn,
        description:
          'Record one external AI observe-decision-act loop turn so the Dev Console supervisor lane can show why the external supervisor acted.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'observed', 'decision'],
          additionalProperties: false,
          properties: {
            ...supervisorTurnProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.runQuality,
        description:
          'Run the modular source quality pipeline from the external supervisor side, then record the quality run summary and artifacts in the internal AI run ledger.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId'],
          additionalProperties: false,
          properties: {
            ...qualityProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.promoteOrHandoff,
        description:
          'Make the external supervisor promotion decision for a passed internal AI task: promote the isolated worktree result, hand off, or reject.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'decision'],
          additionalProperties: false,
          properties: {
            ...promotionProperties(),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.setExecutionProfile,
        description:
          'Record a supervisor execution-profile control event for a task: Solo/Team mode, provider/model, thinking depth, max steps, and timeout.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'profile'],
          additionalProperties: false,
          properties: {
            ...profileControlProperties(executionProfileSchema),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.setPermissionProfile,
        description:
          'Record a supervisor permission-profile control event for a task: low-risk auto approval or full access with high-risk allowances.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'profile'],
          additionalProperties: false,
          properties: {
            ...profileControlProperties(permissionProfileSchema),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.setPluginProfile,
        description:
          'Record a supervisor plugin-profile control event for a task: enabled plugins, disabled plugins, and plugin config references.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'profile'],
          additionalProperties: false,
          properties: {
            ...profileControlProperties(pluginProfileSchema),
            ...gatewayProperties(),
          },
        },
      },
      {
        name: ToolNames.repairTask,
        description:
          'Create and submit the next explicit repair task from a failed supervised task decision, with optional one-shot profile overrides.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            ...profileOverrideProperties(taskRequestSchema),
            ...gatewayProperties(),
            ...pollProperties(),
          },
        },
      },
      {
        name: ToolNames.abortRun,
        description: 'Abort one supervised internal AI run through the app-local gateway.',
        inputSchema: {
          type: 'object',
          required: ['request'],
          additionalProperties: false,
          properties: {
            request: abortRequestSchema,
            ...gatewayProperties(),
          },
        },
      },
    ],
  }
}

function readToolInput(rootDir, inputPath) {
  if (!inputPath) return {}
  const raw =
    inputPath === '-'
      ? readFileSync(0, 'utf-8')
      : readFileSync(resolve(rootDir, inputPath), 'utf-8')
  return raw.trim() ? JSON.parse(raw) : {}
}

function numberInput(input, key, fallback) {
  const value = input[key]
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function nullableNumberInput(input, key) {
  const value = input[key]
  return Number.isFinite(value) ? value : null
}

function createClientOptions(command, input) {
  return {
    command,
    file: null,
    gateway: input.gateway ?? 'app',
    url: input.url ?? null,
    workspaceRoot: input.workspaceRoot ?? input.request?.workspaceRoot ?? null,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    sessionId: input.sessionId ?? null,
    latest: Boolean(input.latest),
    poll: Boolean(input.poll),
    json: true,
    output: null,
    intervalMs: numberInput(input, 'intervalMs', 1_000),
    maxIntervalMs: numberInput(input, 'maxIntervalMs', 5_000),
    pollTimeoutMs: numberInput(input, 'pollTimeoutMs', 600_000),
    requestTimeoutMs: numberInput(input, 'requestTimeoutMs', 120_000),
    afterEventCreatedAt: nullableNumberInput(input, 'afterEventCreatedAt'),
    eventLimit: nullableNumberInput(input, 'eventLimit'),
    runLimit: nullableNumberInput(input, 'runLimit'),
    message: input.message ?? null,
    toolName: input.toolName ?? input.tool ?? null,
    toolArgsJson: input.args ? JSON.stringify(input.args) : null,
    toolArgsFile: null,
    requestedBy: input.requestedBy ?? null,
    decision: input.decision ?? null,
    riskLevel: input.riskLevel ?? null,
    approvalId: input.approvalId ?? null,
    target: input.target ?? null,
    reason: input.reason ?? null,
    commitMessage: input.commitMessage ?? null,
    observed: input.observed ?? null,
    actionSummary: input.actionSummary ?? null,
    reasonSummary: input.reasonSummary ?? null,
    result: input.result ?? null,
    nextWatch: input.nextWatch ?? null,
    turnJson: null,
    turnFile: null,
    suiteIds: Array.isArray(input.suiteIds) ? input.suiteIds : [],
    qualityRunId: input.qualityRunId ?? null,
    qualityPolicy: input.qualityPolicy ?? null,
    qualityMode: input.qualityMode === 'all' ? 'all' : 'changed',
    baseRef: input.baseRef ?? null,
    bail: Boolean(input.bail),
    profile: input.profile ?? null,
    profileJson: null,
    profileFile: null,
    executionProfileJson: null,
    executionProfileFile: null,
    pluginProfileJson: null,
    pluginProfileFile: null,
    permissionProfileJson: null,
    permissionProfileFile: null,
    supervisorProfileJson: null,
    supervisorProfileFile: null,
    agentMode: null,
    providerId: null,
    modelId: null,
    teamProfileId: null,
    thinkingDepth: null,
    maxSteps: null,
    runnerTimeoutMs: null,
    enabledPluginIds: [],
    disabledPluginIds: [],
    pluginConfigRefs: [],
    allowInactivePluginSuggestions: null,
    permissionMode: null,
    allowHighRiskTools: input.allowHighRisk === true ? true : null,
    allowDestructiveGit: null,
    allowOutsideWorkspaceWrite: null,
    requireHumanConfirmationFor: [],
    supervisorLoopMode: null,
    maxSupervisorTurns: null,
    stopOnFirstFailure: null,
    appendStrategy: null,
    loopTurnLimit: numberInput(input, 'loopTurnLimit', 3),
    act: Boolean(input.act),
    recordTurn: input.recordTurn === false ? false : true,
    recordEvent: input.recordEvent === false ? false : true,
    executionProfile: input.executionProfile ?? null,
    pluginProfile: input.pluginProfile ?? null,
    permissionProfile: input.permissionProfile ?? null,
    supervisorProfile: input.supervisorProfile ?? null,
    help: false,
  }
}

async function callTool(name, input) {
  const commandByTool = {
    [ToolNames.submitTask]: 'submit',
    [ToolNames.statusTask]: 'status',
    [ToolNames.watchTask]: 'watch',
    [ToolNames.observeTask]: 'observe',
    [ToolNames.supervisorEvents]: 'supervisor-events',
    [ToolNames.superviseTask]: 'supervise',
    [ToolNames.superviseLoop]: 'supervise-loop',
    [ToolNames.appendMessage]: 'append-message',
    [ToolNames.probeTool]: 'probe-tool',
    [ToolNames.provideApproval]: 'provide-approval',
    [ToolNames.recordSupervisorTurn]: 'record-supervisor-turn',
    [ToolNames.runQuality]: 'run-quality',
    [ToolNames.promoteOrHandoff]: 'promote-or-handoff',
    [ToolNames.setExecutionProfile]: 'set-execution-profile',
    [ToolNames.setPermissionProfile]: 'set-permission-profile',
    [ToolNames.setPluginProfile]: 'set-plugin-profile',
    [ToolNames.repairTask]: 'repair',
    [ToolNames.health]: 'health',
    [ToolNames.abortRun]: 'abort',
  }
  const command = commandByTool[name]
  if (!command) {
    throw new Error(`Unknown self-iteration supervisor tool: ${name}`)
  }

  const clientOptions = createClientOptions(command, input)
  const gatewayUrl = resolveGatewayUrl(clientOptions)
  let output

  if (name === ToolNames.health) {
    output = await readHttpJson(new URL('/health', `${gatewayUrl}/`).toString(), {
      timeoutMs: clientOptions.requestTimeoutMs,
    })
  } else if (name === ToolNames.submitTask) {
    if (!input.request || typeof input.request !== 'object') {
      throw new Error(`${ToolNames.submitTask} requires input.request.`)
    }
    output = await submitTaskPayload(gatewayUrl, clientOptions, input.request)
  } else if (name === ToolNames.statusTask) {
    output = await statusTask(gatewayUrl, clientOptions, false)
  } else if (name === ToolNames.watchTask) {
    output = await statusTask(gatewayUrl, clientOptions, true)
  } else if (name === ToolNames.observeTask) {
    output = await observeTask(gatewayUrl, clientOptions)
  } else if (name === ToolNames.supervisorEvents) {
    output = await supervisorEvents(gatewayUrl, clientOptions)
  } else if (name === ToolNames.superviseTask) {
    output = await superviseTask(findProjectRoot(), gatewayUrl, clientOptions)
  } else if (name === ToolNames.superviseLoop) {
    output = await superviseLoopTask(findProjectRoot(), gatewayUrl, clientOptions)
  } else if (name === ToolNames.appendMessage) {
    output = await appendMessage(gatewayUrl, clientOptions)
  } else if (name === ToolNames.probeTool) {
    output = await probeTool(findProjectRoot(), gatewayUrl, clientOptions)
  } else if (name === ToolNames.provideApproval) {
    output = await provideApproval(gatewayUrl, clientOptions)
  } else if (name === ToolNames.recordSupervisorTurn) {
    output = await recordSupervisorTurn(findProjectRoot(), gatewayUrl, clientOptions)
  } else if (name === ToolNames.runQuality) {
    output = await runQuality(findProjectRoot(), gatewayUrl, clientOptions)
  } else if (name === ToolNames.promoteOrHandoff) {
    output = await promoteOrHandoff(gatewayUrl, clientOptions)
  } else if (name === ToolNames.setExecutionProfile) {
    output = await setExecutionProfile(gatewayUrl, clientOptions)
  } else if (name === ToolNames.setPermissionProfile) {
    output = await setPermissionProfile(gatewayUrl, clientOptions)
  } else if (name === ToolNames.setPluginProfile) {
    output = await setPluginProfile(gatewayUrl, clientOptions)
  } else if (name === ToolNames.repairTask) {
    output = await repairTask(gatewayUrl, clientOptions)
  } else if (name === ToolNames.abortRun) {
    if (!input.request || typeof input.request !== 'object') {
      throw new Error(`${ToolNames.abortRun} requires input.request.`)
    }
    const payload = await readHttpJson(new URL('/runs/abort', `${gatewayUrl}/`).toString(), {
      method: 'POST',
      body: input.request,
      timeoutMs: clientOptions.requestTimeoutMs,
    })
    output = payload.abort ?? payload
  }

  return {
    schemaVersion: 1,
    kind: ToolCallKind,
    generatedAt: new Date().toISOString(),
    toolName: name,
    gateway: {
      mode: clientOptions.gateway,
      url: gatewayUrl,
    },
    output,
  }
}

async function runToolCommand(rootDir, options) {
  if (options.command === 'list') {
    return buildManifest()
  }
  if (options.command === 'call') {
    if (!options.name) {
      throw new Error('--name is required for task-tools call.')
    }
    return callTool(options.name, readToolInput(rootDir, options.input))
  }
  throw new Error(`Unknown self-iteration task-tools command: ${options.command}`)
}

function printTextResult(result) {
  if (result.kind === ToolManifestKind) {
    console.info('Self-iteration supervisor tools:')
    for (const tool of result.tools) {
      console.info(`- ${tool.name}: ${tool.description}`)
    }
    return
  }

  if (result.kind === ToolCallKind) {
    console.info(`Self-iteration supervisor tool: ${result.toolName}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    const decision = result.output?.decision ?? result.output?.source?.decision
    if (decision) {
      console.info(`Decision: ${decision.recommendedAction ?? 'unknown'}`)
    }
    return
  }

  console.info(JSON.stringify(result, null, 2))
}

async function main() {
  const rootDir = findProjectRoot()
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const result = await runToolCommand(rootDir, options)
  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), result)
  }
  if (options.json) {
    console.info(JSON.stringify(result, null, 2))
  } else {
    printTextResult(result)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

export { buildManifest, callTool, parseArgs, runToolCommand, ToolNames }
