import {
  ReflectToolCallToolName,
  SerialToolChainToolName,
  TimedToolCallToolName,
} from '@velaros/agent-runtime'

import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

import type { ReflectToolCallInput, TimedToolCallInput, ToolChainInput } from './TimedToolCall'
import { reflectToolCallSchema, timedToolCallSchema, toolChainSchema } from './TimedToolCall'

const callToolWithTimeout = defineVelaTool<TimedToolCallInput>({
  name: 'call_tool_with_timeout',
  role: 'execute',
  category: 'general',
  summary: '用显式超时包装一次当前可见工具调用。',
  suitable: ['目标工具可能等待较久，但到点后需要把控制权还给模型继续判断。'],
  forbidden: ['不要调用自身；不要用它绕过未暴露、未授权或当前模式不可用的工具。'],
  protocol: [
      '选择当前轮已经可见的目标工具。',
      '设置具体 timeoutMs。',
      '超时结果返回后，由模型决定重试、改用 wait_for_observation、后台化命令或终止路径。',
    ],
  usage: ['传 toolName、args、timeoutMs；args 必须符合目标工具 schema。'],
  examples: [{ toolName: "wait_for_observation", args: { reason: "server boot", target: { kind: "port", port: 5173, expected: "open" }, timeoutMs: 10000 }, timeoutMs: 12000 }],
  notes: ['这是受控嵌套调用入口；执行结果会作为本工具的 tool result 返回给模型。'],
  schema: timedToolCallSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${TimedToolCallToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
})

const callToolChain = defineVelaTool<ToolChainInput>({
  name: 'call_tool_chain',
  role: 'execute',
  category: 'general',
  summary: '按顺序执行一组当前可见工具调用。',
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
  examples: [{ steps: [{ toolName: "velaros_workspace_read", args: { paths: ["package.json"], maxChars: 20000 } }, { toolName: "velaros_workspace_search", args: { query: "ToolExecutor" } }], defaultTimeoutMs: 10000 }],
  notes: ['这是受控串行执行入口；每个步骤仍会作为独立具体工具调用展示。'],
  schema: toolChainSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${SerialToolChainToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
})

const reflectToolCall = defineVelaTool<ReflectToolCallInput>({
  name: ReflectToolCallToolName,
  role: 'execute',
  category: 'general',
  summary:
    '隐藏工具反射代理：在不把目标工具 schema 驻留到 AI SDK tools 的情况下，受控调用一个已授权但当前隐藏的工具。',
  suitable: [
    '只需要偶发调用一次隐藏工具，page-in 下一轮会占用动态工具空间。',
    '已经通过 tool_read(ids:["tool:<name>"], detail:"schema_preview") 确认目标工具用途和 inputSchema，并能提供符合目标 schema 的参数。',
  ],
  forbidden: [
    '不要用它绕过权限、确认流或插件开启流程。',
    '不要调用控制工具或未知工具。',
    '不要根据工具名或相似工具猜字段；未读取 schema_preview 时不要反射调用。',
    '需要连续使用某工具时，优先 tool_replace 换入，让下一轮 AI SDK 暴露真实 schema。',
  ],
  protocol: [
    '先用 tool_map/tool_find/tool_page 通过 domainIds/toolOsStates 或省略状态过滤查目标工具状态；目标通常应是 toolOsState=loadable 且 reflectEligible。',
    '再用 tool_read(ids:["tool:<name>"], detail:"schema_preview") 读取权威 inputSchema，并删除 inputSchema.properties 未声明的字段。',
    '目标工具仍走同一个 ToolExecutor、ExecutionPolicy、权限校验、确认流和审计事件。',
    'UI 会显示嵌套的真实目标工具调用；本工具只是反射入口。',
  ],
  usage: [
    '传 toolName、args、timeoutMs、reason；args 必须已按目标工具 schema 构造，不能复用相似工具字段。',
  ],
  examples: [
    {
      toolName: 'velaros_workspace_read',
      args: { paths: ['package.json'], maxChars: 20_000 },
      timeoutMs: 10_000,
      reason: '只需要一次读取，不值得 page-in 常驻',
    },
  ],
  notes: [
    '反射调用不改变后续 AI SDK tools；需要常驻请使用 tool_replace。',
    'workspace 路径/目录发现用 velaros_workspace_list_files；文件正文读取才用 velaros_workspace_read。',
  ],
  schema: reflectToolCallSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${ReflectToolCallToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
})

const timedToolCallTools = {
  [TimedToolCallToolName]: callToolWithTimeout,
  [SerialToolChainToolName]: callToolChain,
  [ReflectToolCallToolName]: reflectToolCall,
}

export { timedToolCallTools }
