import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, writeJsonFile } from '../quality/common.mjs'

import { booleanFlag, parseFlagArgs, stringFlag } from './lib/arg-parser.mjs'
import {
  createClientOptionsFromToolInput,
  resolveGatewayUrl,
} from './lib/client-options.mjs'
import { readHttpJson } from './lib/http-json.mjs'
import {
  appendMessage,
  observeTask,
  probeTool,
  provideApproval,
  promoteOrHandoff,
  recordSupervisorTurn,
  repairTask,
  runQuality,
  runtimeContext,
  setExecutionProfile,
  setPermissionProfile,
  setPluginProfile,
  statusTask,
  supervisorEvents,
  superviseLoopTask,
  superviseTask,
  submitTaskPayload,
  takeoverTurn,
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
  runtimeContext: 'velaros_self_iteration_runtime_context',
  takeoverTurn: 'velaros_self_iteration_takeover_turn',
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

const CommandByToolName = {
  [ToolNames.submitTask]: 'submit',
  [ToolNames.statusTask]: 'status',
  [ToolNames.watchTask]: 'watch',
  [ToolNames.observeTask]: 'observe',
  [ToolNames.supervisorEvents]: 'supervisor-events',
  [ToolNames.superviseTask]: 'supervise',
  [ToolNames.superviseLoop]: 'supervise-loop',
  [ToolNames.appendMessage]: 'append-message',
  [ToolNames.probeTool]: 'probe-tool',
  [ToolNames.runtimeContext]: 'runtime-context',
  [ToolNames.takeoverTurn]: 'takeover-turn',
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

const ToolCallHandlers = {
  [ToolNames.health]: async ({ gatewayUrl, clientOptions }) =>
    readHttpJson(new URL('/health', `${gatewayUrl}/`).toString(), {
      timeoutMs: clientOptions.requestTimeoutMs,
    }),

  [ToolNames.submitTask]: async ({ input, gatewayUrl, clientOptions, rootDir }) => {
    if (!input.request || typeof input.request !== 'object') {
      throw new Error(`${ToolNames.submitTask} requires input.request.`)
    }
    return submitTaskPayload(gatewayUrl, clientOptions, input.request, rootDir)
  },

  [ToolNames.statusTask]: async ({ gatewayUrl, clientOptions }) =>
    statusTask(gatewayUrl, clientOptions, false),

  [ToolNames.watchTask]: async ({ gatewayUrl, clientOptions }) =>
    statusTask(gatewayUrl, clientOptions, true),

  [ToolNames.observeTask]: async ({ gatewayUrl, clientOptions }) =>
    observeTask(gatewayUrl, clientOptions),

  [ToolNames.supervisorEvents]: async ({ gatewayUrl, clientOptions }) =>
    supervisorEvents(gatewayUrl, clientOptions),

  [ToolNames.superviseTask]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    superviseTask(rootDir, gatewayUrl, clientOptions),

  [ToolNames.superviseLoop]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    superviseLoopTask(rootDir, gatewayUrl, clientOptions),

  [ToolNames.appendMessage]: async ({ gatewayUrl, clientOptions }) =>
    appendMessage(gatewayUrl, clientOptions),

  [ToolNames.probeTool]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    probeTool(rootDir, gatewayUrl, clientOptions),

  [ToolNames.runtimeContext]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    runtimeContext(rootDir, gatewayUrl, clientOptions),

  [ToolNames.takeoverTurn]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    takeoverTurn(rootDir, gatewayUrl, clientOptions),

  [ToolNames.provideApproval]: async ({ gatewayUrl, clientOptions }) =>
    provideApproval(gatewayUrl, clientOptions),

  [ToolNames.recordSupervisorTurn]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    recordSupervisorTurn(rootDir, gatewayUrl, clientOptions),

  [ToolNames.runQuality]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    runQuality(rootDir, gatewayUrl, clientOptions),

  [ToolNames.promoteOrHandoff]: async ({ gatewayUrl, clientOptions }) =>
    promoteOrHandoff(gatewayUrl, clientOptions),

  [ToolNames.setExecutionProfile]: async ({ gatewayUrl, clientOptions }) =>
    setExecutionProfile(gatewayUrl, clientOptions),

  [ToolNames.setPermissionProfile]: async ({ gatewayUrl, clientOptions }) =>
    setPermissionProfile(gatewayUrl, clientOptions),

  [ToolNames.setPluginProfile]: async ({ gatewayUrl, clientOptions }) =>
    setPluginProfile(gatewayUrl, clientOptions),

  [ToolNames.repairTask]: async ({ gatewayUrl, clientOptions, rootDir }) =>
    repairTask(gatewayUrl, clientOptions, rootDir),

  [ToolNames.abortRun]: async ({ input, gatewayUrl, clientOptions }) => {
    if (!input.request || typeof input.request !== 'object') {
      throw new Error(`${ToolNames.abortRun} requires input.request.`)
    }
    const payload = await readHttpJson(new URL('/runs/abort', `${gatewayUrl}/`).toString(), {
      method: 'POST',
      body: input.request,
      timeoutMs: clientOptions.requestTimeoutMs,
    })
    return payload.abort ?? payload
  },
}

const ToolCliFlagSpecs = [
  booleanFlag(['--help', '-h'], 'help'),
  booleanFlag(['--json'], 'json'),
  stringFlag(['--name'], 'name'),
  stringFlag(['--input'], 'input'),
  stringFlag(['--output'], 'output'),
]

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

  return parseFlagArgs(argv, options, ToolCliFlagSpecs, {
    startIndex: command === 'help' ? 0 : 1,
    label: 'self-iteration task-tools argument',
  })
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
        name: ToolNames.runtimeContext,
        description:
          'Inspect the exact latest internal-AI turn context when available, or synthesize one with the same runtime prompt/tool builder, including visible tools and optional tool schemas for external-AI debugging.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            message: {
              type: 'string',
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
            orchestratorPhase: {
              type: 'string',
              enum: ['Discovery', 'Replay', 'Mutate', 'Verify', 'Synthesis'],
            },
            includeSystemPrompt: {
              type: 'boolean',
            },
            includeToolSchemas: {
              type: 'boolean',
            },
            preferLiveContext: {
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
        name: ToolNames.takeoverTurn,
        description:
          'Start an auditable external-AI takeover turn: capture the internal AI runtime context, return the exact tool/control surface the external AI can use next, and show the takeover intent in the Dev Console supervisor lane.',
        inputSchema: {
          type: 'object',
          required: ['workspaceRoot', 'taskId', 'instruction'],
          additionalProperties: false,
          properties: {
            ...taskLocatorProperties(),
            instruction: {
              type: 'string',
              minLength: 1,
              description:
                'Self-instruction written by the external AI before it acts as the supervisor/developer for this turn.',
            },
            intent: {
              type: 'string',
              enum: ['inspect', 'act', 'verify', 'repair', 'promote', 'handoff'],
              default: 'inspect',
            },
            observations: {
              type: 'array',
              items: {
                type: 'string',
                minLength: 1,
              },
              default: [],
            },
            completedActions: {
              type: 'array',
              items: {
                type: 'string',
                minLength: 1,
              },
              default: [],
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
            orchestratorPhase: {
              type: 'string',
              enum: ['Discovery', 'Replay', 'Mutate', 'Verify', 'Synthesis'],
            },
            includeSystemPrompt: {
              type: 'boolean',
            },
            includeToolSchemas: {
              type: 'boolean',
            },
            preferLiveContext: {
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

async function callTool(name, input) {
  const command = CommandByToolName[name]
  const handler = ToolCallHandlers[name]
  if (!command || !handler) {
    throw new Error(`Unknown self-iteration supervisor tool: ${name}`)
  }

  const clientOptions = createClientOptionsFromToolInput(command, input)
  const gatewayUrl = resolveGatewayUrl(clientOptions)
  const rootDir = findProjectRoot()
  const output = await handler({ input, clientOptions, gatewayUrl, rootDir })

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

const ToolCliCommandHandlers = {
  list: async () => buildManifest(),
  call: async ({ rootDir, options }) => {
    if (!options.name) {
      throw new Error('--name is required for task-tools call.')
    }
    return callTool(options.name, readToolInput(rootDir, options.input))
  },
}

async function runToolCommand(rootDir, options) {
  const handler = ToolCliCommandHandlers[options.command]
  if (!handler) throw new Error(`Unknown self-iteration task-tools command: ${options.command}`)
  return handler({ rootDir, options })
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
