import { SerialToolChainToolName, TimedToolCallToolName } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { timedToolCallSchema, toolChainSchema } from './TimedToolCall'
import type { TimedToolCallInput, ToolChainInput } from './TimedToolCall'

const callToolWithTimeout: VelaTool<TimedToolCallInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '用显式超时包装一次当前可见工具调用。',
    suitable: ['目标工具可能等待较久，但到点后需要把控制权还给模型继续判断。'],
    forbidden: ['不要调用自身；不要用它绕过未暴露、未授权或当前模式不可用的工具。'],
    protocol: [
      '选择当前轮已经可见的目标工具。',
      '设置具体 timeoutMs。',
      '超时结果返回后，由模型决定重试、改用 wait_for_observation、后台化命令或终止路径。',
    ],
    usage: ['传 toolName、args、timeoutMs；args 必须符合目标工具 schema。'],
    examples: [
      '包住短等待：call_tool_with_timeout({ toolName: "wait_for_observation", args: { reason: "server boot", target: { kind: "port", port: 5173, expected: "open" }, timeoutMs: 10000 }, timeoutMs: 12000 })。',
    ],
    notes: ['这是受控嵌套调用入口；执行结果会作为本工具的 tool result 返回给模型。'],
  }),
  schema: timedToolCallSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${TimedToolCallToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
}

const callToolChain: VelaTool<ToolChainInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '按顺序执行一组当前可见工具调用。',
    suitable: [
      '多步操作已经明确，不需要等模型读取上一步结果才能决定下一步。',
      '希望减少多轮模型往返，同时保留每个具体工具的前端 start/done 展示。',
    ],
    forbidden: [
      '不要用于后一步参数依赖前一步输出的场景。',
      '不要把控制流工具作为步骤；使用步骤自己的 timeoutMs。',
    ],
    protocol: [
      '按真实依赖顺序填写 steps。',
      '给可能等待的步骤设置 timeoutMs，或设置 defaultTimeoutMs。',
      '默认 stopOnError=true；只有后续步骤与失败步骤互不依赖时才设为 false。',
      '链式执行结果返回后，由模型根据 steps 汇总决定是否继续下一轮。',
    ],
    usage: [
      '传 steps、defaultTimeoutMs、stopOnError；每个 step 包含 toolName、args、可选 timeoutMs。',
    ],
    examples: [
      '连续检查：call_tool_chain({ steps: [{ toolName: "velaros_workspace_read", args: { paths: ["package.json"], maxChars: 20000 } }, { toolName: "velaros_workspace_search", args: { query: "ToolExecutor" } }], defaultTimeoutMs: 10000 })。',
    ],
    notes: ['这是受控串行执行入口；每个步骤仍会作为独立具体工具调用展示。'],
  }),
  schema: toolChainSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${SerialToolChainToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
}

const timedToolCallTools = {
  [TimedToolCallToolName]: callToolWithTimeout,
  [SerialToolChainToolName]: callToolChain,
}

export { timedToolCallTools }
