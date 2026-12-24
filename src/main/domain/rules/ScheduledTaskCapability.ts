/** 只有随桌面安装的 scheduled-tasks 包可以申请这个宿主模块。 */
import type { OperationSurface } from '@velaros-ai/velaros/kernel'
import { TaskNameLimit, TaskPromptLimit } from '@shared/ScheduledTaskSchedule'

export const ScheduledTaskFeatureId = 'scheduled-tasks'
const text = { type: 'string', minLength: 1 } as const
const id = { ...text, maxLength: 36 } as const
const write = { effects: 'write', allowedModes: ['execute'], hasInput: true } as const

export const ScheduledTaskCapability = {
  specifier: 'velaros:scheduled-tasks',
  namespace: 'scheduledTasks',
  methods: ['list', 'createDraft', 'pause'],
  revision: '1',
  declarations: `declare module 'velaros:scheduled-tasks' {
    /** List summaries for projects bound to this conversation. */
    export function list(): Promise<{id:string; name:string; projectRoot:string; enabled:boolean; readiness:string; nextAt:number|null}[]>
    /** Save a disabled project draft after the user confirms the contents and local schedule. */
    export function createDraft(input:{projectRoot:string; name:string; prompt:string; schedule:{start:string; frequency:'once'|'daily'|'weekly'; weekdays?:number[]}}):Promise<{id:string}>
    /** Ask the user to pause future scheduling of a visible task. */
    export function pause(input:{id:string}):Promise<{id:string; enabled:false}>
  }`,
  template: `import {list} from 'velaros:scheduled-tasks'\nconst tasks = await list()`,
  operations: {
    list: {
      summary: 'List task summaries for the current conversation’s projects.',
      input: { type: 'null' },
      output: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id,
            name: text,
            projectRoot: text,
            enabled: { type: 'boolean' },
            readiness: text,
            nextAt: { anyOf: [{ type: 'number' }, { type: 'null' }] },
          },
          required: ['id', 'name', 'projectRoot', 'enabled', 'readiness', 'nextAt'],
          additionalProperties: false,
        },
      },
      effects: 'none',
      allowedModes: ['execute', 'observe'],
      hasInput: false,
    },
    createDraft: {
      ...write,
      summary: 'Request user approval to save a project task for trial in Desktop.',
      input: {
        type: 'object',
        properties: {
          projectRoot: text,
          name: { ...text, maxLength: TaskNameLimit },
          prompt: { ...text, maxLength: TaskPromptLimit },
          schedule: {
            type: 'object',
            properties: {
              start: text,
              frequency: { enum: ['once', 'daily', 'weekly'] },
              weekdays: {
                type: 'array',
                items: { type: 'integer', minimum: 0, maximum: 6 },
                minItems: 1,
                maxItems: 7,
              },
            },
            required: ['start', 'frequency'],
            additionalProperties: false,
          },
        },
        required: ['projectRoot', 'name', 'prompt', 'schedule'],
        additionalProperties: false,
      },
      output: { type: 'object', properties: { id }, required: ['id'], additionalProperties: false },
    },
    pause: {
      ...write,
      summary: 'Request user approval to pause future runs of a visible task.',
      input: { type: 'object', properties: { id }, required: ['id'], additionalProperties: false },
      output: {
        type: 'object',
        properties: { id, enabled: { const: false } },
        required: ['id', 'enabled'],
        additionalProperties: false,
      },
    },
  },
} satisfies OperationSurface
