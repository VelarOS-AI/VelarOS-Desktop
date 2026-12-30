import type { OperationSurface } from '@velaros-ai/velaros/kernel'

const text = { type: 'string', minLength: 1, maxLength: 512 } as const
const selection = { id: { ...text, maxLength: 214 }, generation: text }
const pure = { effects: 'none', allowedModes: ['execute', 'observe'], hasInput: true } as const
/** 插件目录的安装及授权。 */
export const AgentFeatureCenterCapability = {
  specifier: 'velaros:feature-center',
  namespace: 'featureCenter',
  revision: '7',
  methods: ['search', 'request', 'requestTool', 'listOperations', 'invokeOperation'],
  declarations: `/** Discover installed and downloadable Features. Search here when the current tools cannot complete a task. */
declare module 'velaros:feature-center' {
  interface Feature { commandDetected?: boolean; upstream?: string; id: string; name: string; description: string; version: string; status: 'ready' | 'enabled' | 'next-run' | 'disabled' | 'available' }
  /** For tools ready means the guide is available. If commandDetected is false, check prepared paths and use requestTool for missing commands. Use short task keywords, or omit query to browse. cached means the remote catalog could not be refreshed. */
  export function search(input: { query?: string; limit?: number }): Promise<{ catalog: 'current' | 'cached'; items: Feature[] }>
  /** Request approval or attach an enabled Feature to this session. Continue only on ready. next-run requires a new main task. Respect declined. */
  export function request(input: { id: string; reason: string }): Promise<{ id: string; status: 'ready' | 'next-run' | 'declined'; generation?: string | null }>
  /** Ask the host for a missing executable. Give its command name and purpose, without shell arguments or a URL. Reuse executable in the next execution. */
  export function requestTool(input: { command: string; reason: string }): Promise<{ status: 'installed' | 'available' | 'declined' | 'unavailable' | 'failed'; executable?:string }>
  /** After request returns ready, discover this session's pure v2 author operations and their JSON schemas using that receipt. */
  export function listOperations(input: { id: string; generation: string }): Promise<{operations: {module:string; operation:string; summary:string; hasInput:boolean; requiresInput:boolean; inputSchema:object; outputSchema:object}[]}>
  /** Invoke one discovered self-contained browser operation with its exact receipt and JSON input. Node, writes, network and host SDK calls are unavailable through this bridge. */
  export function invokeOperation(input: { id:string; generation:string; module:string; operation:string; input?:unknown }): Promise<{value:unknown}>
}`,
  template: `import { search } from 'velaros:feature-center'\nconst catalog = await search({ query: 'PDF' })`,
  operations: {
    listOperations: {
      ...pure,
      summary:
        'List pure operations in the approved v2 installation, including input and output schemas.',
      input: {
        type: 'object',
        properties: selection,
        required: ['id', 'generation'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: { operations: { type: 'array', items: { type: 'object' } } },
        required: ['operations'],
        additionalProperties: false,
      },
    },
    invokeOperation: {
      ...pure,
      summary:
        'Call a discovered pure author operation in the isolated Worker using its exact approved generation.',
      input: {
        type: 'object',
        properties: { ...selection, module: text, operation: text, input: {} },
        required: ['id', 'generation', 'module', 'operation'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: { value: {} },
        required: ['value'],
        additionalProperties: false,
      },
    },
    search: {
      summary:
        'Search the Feature center by task in Chinese or English, including disabled and downloadable capabilities.',
      input: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 512 },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        additionalProperties: false,
      },
      output: { type: 'object' },
      effects: 'none',
      allowedModes: ['execute', 'observe'],
      hasInput: true,
    },
    requestTool: {
      summary: 'Request a missing command or interpreter from the host for the main task.',
      input: {
        type: 'object',
        properties: {
          command: { type: 'string', minLength: 1, maxLength: 96 },
          reason: text,
        },
        required: ['command', 'reason'],
        additionalProperties: false,
      },
      output: { type: 'object' },
      effects: 'write',
      allowedModes: ['execute'],
      hasInput: true,
    },
    request: {
      summary: 'Ask the user to install or enable one Feature for the current task.',
      input: {
        type: 'object',
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 214 },
          reason: { type: 'string', minLength: 1, maxLength: 500 },
        },
        required: ['id', 'reason'],
        additionalProperties: false,
      },
      output: { type: 'object' },
      effects: 'write',
      allowedModes: ['execute'],
      hasInput: true,
    },
  },
} satisfies OperationSurface
