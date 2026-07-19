#!/usr/bin/env node
// 用途：通过本机 Velar hooks endpoint 调试对话、工作区成员和运行态。
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

const DefaultEndpointFile = join(tmpdir(), 'velaros-hooks-endpoint.json')
const HooksLoginRequiredMessage = 'VelarOS Hooks 暂不可用，请先打开客户端并登录。'
const WorkbenchOperations = new Set([
  'list',
  'start',
  'events',
  'send',
  'guide',
  'input',
  'focus',
  'screenshot',
  'abort',
  'approve',
  'reject',
  'runtime',
  'wait',
  'stream',
  'follow',
  'status',
  'transcript',
  'debug',
])

function printUsage() {
  console.log(`Velar Hooks CLI

Folder+Session 模型：--session 既可是对话(folder)id，也可是其中某工作区(成员会话)id。
所有命令统一解析：folder id → 该对话最近活跃的工作区成员；成员 id 直接命中。
不知道 id 就先跑 list 发现；命令返回里的 resolvedSessionId / sessionFound 告诉你实际命中的成员。

Usage:
  node scripts/tools/velar-hooks.mjs list                                                   # 列出所有对话+工作区成员(id/space/标题/活跃)
  node scripts/tools/velar-hooks.mjs ping [--timeout-ms N]                                   # renderer hook 桥活性探测(ping/pong 往返;零副作用,不建会话)
  node scripts/tools/velar-hooks.mjs events [--after N] [--session ID] [--kind KIND]
  node scripts/tools/velar-hooks.mjs send --session ID [--workspace-context ID] [--workspace-root PATH] [发送配置] <message>   # 每次都把会话窗口带到前台聚焦（操作可见）
  node scripts/tools/velar-hooks.mjs guide --session ID [--workspace-context ID] <message>
  node scripts/tools/velar-hooks.mjs input --session ID <answer>                              # 应答会话的"等待输入"追问（等价前端输入框回答）
  node scripts/tools/velar-hooks.mjs focus --session ID                                       # 窗口前置+把目标会话切成界面当前选中（纯界面导航，不发消息；归档对话不切）
  node scripts/tools/velar-hooks.mjs screenshot --session ID [--out-dir DIR]                  # 截会话窗口存 PNG，返回文件路径（自证界面反馈）
  node scripts/tools/velar-hooks.mjs preview --session ID --instance ID [--title TITLE]        # 显示 browser 子 Agent 的独立系统画中画窗口
  node scripts/tools/velar-hooks.mjs abort --session ID [--workspace-context ID] [reason]
  node scripts/tools/velar-hooks.mjs approve --session ID [--workspace-context ID]          # 批准待确认的工具调用
  node scripts/tools/velar-hooks.mjs reject --session ID [--workspace-context ID] [reason]  # 拒绝待确认的工具调用
  node scripts/tools/velar-hooks.mjs runtime --session ID [--workspace-context ID]          # 实时运行态（running/待确认/待输入/排队/后台job）
  node scripts/tools/velar-hooks.mjs wait --session ID [--timeout-ms N]                       # 长轮询：挂起直到空闲/待确认/待输入/超时才返回（免 sleep 轮询）
  node scripts/tools/velar-hooks.mjs stream --session ID [--keep] [--timeout-ms N]            # SSE 实时进度流：运行事件+心跳(idleMs)逐行推送，默认遇终态自动结束
  node scripts/tools/velar-hooks.mjs follow --session ID [--workspace-context ID] [--timeout S] [--interval S] [--auto-approve]  # 实时监督循环
  node scripts/tools/velar-hooks.mjs status --session ID [--workspace-context ID]
  node scripts/tools/velar-hooks.mjs transcript --session ID [--workspace-context ID] [--limit N]
  node scripts/tools/velar-hooks.mjs debug --session ID [--workspace-context ID] [--limit N]   # providerTurns（调试面板下载等价，按工作区分区）
  node scripts/tools/velar-hooks.mjs plugin list|install <id>|enable <id>|disable <id>          # 资源插件运维（headless 驱动插件市场链路；装态轮询 plugin list）
  node scripts/tools/velar-hooks.mjs navigate --page settings [--tab plugins] [--focus provider]   # 主窗口页面导航（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs config get --key chat|system                               # 读配置（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs config patch --key chat --json '{"provider":"<provider-id>","model":"<model-id>"}'   # 顶层浅合并改配置（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs bubble show --title T --body B [--anchor ID] [--options a=选项A,b=选项B] [--input] [--next]  # AI 引导气泡
  node scripts/tools/velar-hooks.mjs bubble wait [--bubble ID] [--timeout-ms N]                 # 等用户应答（optionId/text/next/dismiss）
  node scripts/tools/velar-hooks.mjs bubble hide
  node scripts/tools/velar-hooks.mjs pet open [--locale en-US] [--onboarding] | pet close | pet say [--no-repeat] <message>  # 召唤/收回/模拟用户语音
  node scripts/tools/velar-hooks.mjs schedule-create --name N --prompt P --schedule-json '<JSON>'  # 直通创建定时任务
  node scripts/tools/velar-hooks.mjs compact --session ID                                      # 测试驱动:跑一次内部上下文压缩循环（手动压缩功能已移除,headless 验证压缩链路）
  node scripts/tools/velar-hooks.mjs arm-handoff --session ID                                  # 测试驱动：直接布防转交建议卡（绕过降级判定）
  node scripts/tools/velar-hooks.mjs resolve-handoff --session ID approve|reject               # 等价点击转交卡「开新会话续跑/暂不」

Workbench（除 start/list 外，--session 可替换成 --project-root，自动命中项目最近活跃成员）:

  窗口先行（硬要求）：workbench start 不是后台任务——主进程会先把 --project-root 注册进
  项目工作区（项目列表可见、非 transient），找到或新开该项目的独立 Workbench 窗口并聚焦，
  等窗口 renderer 就绪后才投递任务；会话与流式直接出现在打开的工作台里，不存在隐形会话。
  同项目根的已开窗口会被复用，不会重复开窗。

  node scripts/tools/velar-hooks.mjs workbench list [--project-root PATH]
  node scripts/tools/velar-hooks.mjs workbench start --project-root PATH [--session ID] [发送配置] <message>
  node scripts/tools/velar-hooks.mjs workbench events --project-root PATH [--after N] [--kind KIND]
  node scripts/tools/velar-hooks.mjs workbench send --project-root PATH [发送配置] <message>
  node scripts/tools/velar-hooks.mjs workbench guide --project-root PATH <message>
  node scripts/tools/velar-hooks.mjs workbench input --project-root PATH <answer>
  node scripts/tools/velar-hooks.mjs workbench focus --project-root PATH
  node scripts/tools/velar-hooks.mjs workbench screenshot --project-root PATH [--out-dir DIR]
  node scripts/tools/velar-hooks.mjs workbench abort --project-root PATH [reason]
  node scripts/tools/velar-hooks.mjs workbench approve --project-root PATH
  node scripts/tools/velar-hooks.mjs workbench reject --project-root PATH [reason]
  node scripts/tools/velar-hooks.mjs workbench runtime --project-root PATH
  node scripts/tools/velar-hooks.mjs workbench wait --project-root PATH [--timeout-ms N]
  node scripts/tools/velar-hooks.mjs workbench stream --project-root PATH [--keep] [--timeout-ms N]
  node scripts/tools/velar-hooks.mjs workbench follow --project-root PATH [--timeout S] [--interval S] [--auto-approve]
  node scripts/tools/velar-hooks.mjs workbench status --project-root PATH
  node scripts/tools/velar-hooks.mjs workbench transcript --project-root PATH [--limit N]
  node scripts/tools/velar-hooks.mjs workbench debug --project-root PATH [--limit N]

发送配置（send/start，等价 UI composer 的选择，省略则用上下文默认）:
  --reasoning off|low|medium|high|ultra   思考力度 5 档
  --run-profile tiny|compact|balanced|expanded|auto   运行模式
  --model ID                              指定模型
  --provider ID                           指定 provider
  --prompt-features a,b,c                  逗号分隔的提示词特性
  --skills a,b                             选中技能 id（等价 / 选择;消息文本即 $ARGUMENTS 参数）
  --orchestrator on|off                   单人编码编排器
  --goal-mode / --no-goal-mode            目标导向模式开关
  --pure-chat / --no-pure-chat            纯聊天模式开关

Environment:
  VELAR_HOOKS_ENDPOINT_FILE  Endpoint JSON file path. Defaults to ${DefaultEndpointFile}
  VELAR_HOOKS_URL            Override hook server URL.
  VELAR_HOOKS_TOKEN          Override hook token.
`)
}

function parseFlags(args) {
  const flags = {}
  const rest = []
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index]
    if (!item.startsWith('--')) {
      rest.push(item)
      continue
    }
    const key = item.slice(2)
    const next = args[index + 1]
    if (!next || next.startsWith('--')) {
      flags[key] = true
      continue
    }
    flags[key] = next
    index += 1
  }
  return { flags, rest }
}

async function resolveEndpoint() {
  if (process.env.VELAR_HOOKS_URL && process.env.VELAR_HOOKS_TOKEN) {
    return {
      url: process.env.VELAR_HOOKS_URL,
      token: process.env.VELAR_HOOKS_TOKEN,
    }
  }

  const endpointFile = process.env.VELAR_HOOKS_ENDPOINT_FILE || DefaultEndpointFile
  const raw = await readFile(endpointFile, 'utf8').catch((error) => {
    throw createHookClientError(
      'HOOKS_UNAVAILABLE',
      `${HooksLoginRequiredMessage} 无法读取 endpoint 文件 ${endpointFile}：${error.message}`
    )
  })
  const endpoint = JSON.parse(raw)
  if (!endpoint?.url || !endpoint?.token) {
    throw createHookClientError(
      'HOOKS_UNAVAILABLE',
      `${HooksLoginRequiredMessage} Endpoint 文件无效：${endpointFile}`
    )
  }
  return endpoint
}

function createHookClientError(code, message, status) {
  const error = new Error(message)
  error.code = code
  if (status !== undefined) error.status = status
  return error
}

function createHookResponseError(response, body) {
  const code = body?.error?.code
  const message = body?.error?.message
  if (code === 'LOGIN_REQUIRED' || code === 'AUTH') {
    return createHookClientError(
      'LOGIN_REQUIRED',
      message || HooksLoginRequiredMessage,
      response.status
    )
  }
  return createHookClientError(
    code || 'HOOK_REQUEST_FAILED',
    `Velar hooks request failed (${response.status}): ${JSON.stringify(body)}`,
    response.status
  )
}

function ignoreTransientHookError(error) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
    throw error
  }
  if (
    error?.code === 'LOGIN_REQUIRED' ||
    error?.code === 'AUTH' ||
    error?.code === 'HOOKS_UNAVAILABLE'
  ) {
    throw error
  }
  return null
}

async function request(path, options = {}) {
  const endpoint = await resolveEndpoint()
  const response = await fetch(`${endpoint.url}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${endpoint.token}`,
      ...(options.headers ?? {}),
    },
  }).catch((error) => {
    throw createHookClientError(
      'HOOKS_UNAVAILABLE',
      `${HooksLoginRequiredMessage} ${error.message}`
    )
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw createHookResponseError(response, body)
  }
  return body
}

function requireFlag(flags, name) {
  const value = flags[name]
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`--${name} is required.`)
}

function optionalFlag(flags, name) {
  const value = flags[name]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function optionalBooleanFlag(flags, name) {
  if (flags[name] === true || flags[name] === 'true') return true
  if (flags[`no-${name}`] === true || flags[name] === 'false') return false
  return undefined
}

/** 把 send 的发送配置 flags 收成 config 对象（全可选，省略字段后端回落默认）。 */
function buildSendConfig(flags) {
  const config = {}
  const skills = optionalFlag(flags, 'skills')
  if (skills)
    config.selectedSkillIds = skills
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  const reasoningLevel = optionalFlag(flags, 'reasoning')
  if (reasoningLevel) config.reasoningLevel = reasoningLevel
  const runProfile = optionalFlag(flags, 'run-profile')
  if (runProfile) config.runProfile = runProfile
  const model = optionalFlag(flags, 'model')
  if (model) config.model = model
  const provider = optionalFlag(flags, 'provider')
  if (provider) config.provider = provider
  const orchestrator = optionalFlag(flags, 'orchestrator')
  if (orchestrator) config.orchestratorMode = orchestrator
  const promptFeatures = optionalFlag(flags, 'prompt-features')
  if (promptFeatures) {
    config.promptFeatures = promptFeatures
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  const goalMode = optionalBooleanFlag(flags, 'goal-mode')
  if (goalMode !== undefined) config.goalMode = goalMode
  const pureChatMode = optionalBooleanFlag(flags, 'pure-chat')
  if (pureChatMode !== undefined) config.pureChatMode = pureChatMode
  return Object.keys(config).length > 0 ? config : undefined
}

function buildScopedCommand(kind, flags, message) {
  return {
    kind,
    source: 'codex',
    sessionId: requireFlag(flags, 'session'),
    workspaceContextId: optionalFlag(flags, 'workspace-context'),
    ...(message ? { message } : {}),
  }
}

const HookImageMediaTypes = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}
const HookImageMaxBytes = 5 * 1024 * 1024

/** --image path1,path2 → send_task 的 imageAttachments(base64;等价 composer 贴图)。 */
function buildSendImageAttachments(flags) {
  const raw = optionalFlag(flags, 'image')
  if (!raw) return undefined
  const paths = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (!paths.length) return undefined
  if (paths.length > 4) throw new Error('--image 一次最多 4 张。')
  return paths.map((imagePath) => {
    const resolved = resolve(imagePath)
    const extension = extname(resolved).toLowerCase()
    const mediaType = HookImageMediaTypes[extension]
    if (!mediaType) {
      throw new Error(
        `--image 不支持的图片类型 "${extension}"(支持 ${Object.keys(HookImageMediaTypes).join('/')})。`
      )
    }
    const bytes = readFileSync(resolved)
    if (bytes.byteLength > HookImageMaxBytes) {
      throw new Error(
        `--image 文件过大(${Math.round(bytes.byteLength / 1024 / 1024)}MB > 5MB): ${resolved}`
      )
    }
    return {
      id: `hook-img-${randomUUID()}`,
      kind: 'image',
      filename: basename(resolved),
      mediaType,
      data: bytes.toString('base64'),
      size: bytes.byteLength,
    }
  })
}

function postHookCommand(command) {
  return request('/v1/hooks/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  })
}

function listWorkbenchSessions(projectRoot) {
  return postHookCommand({
    kind: 'list_sessions',
    source: 'codex',
    surface: 'workbench',
    ...(projectRoot ? { projectRoot } : {}),
  })
}

async function resolveWorkbenchSessionId(flags) {
  const explicitSessionId = optionalFlag(flags, 'session')
  if (explicitSessionId) return explicitSessionId

  const projectRoot = requireFlag(flags, 'project-root')
  const result = await listWorkbenchSessions(projectRoot)
  const sessionId = result?.data?.folders?.[0]?.activeMemberSessionId
  if (typeof sessionId === 'string' && sessionId.trim()) return sessionId.trim()

  throw new Error(
    `No Workbench session found for ${projectRoot}. Run "workbench start --project-root ${projectRoot} <message>" first.`
  )
}

async function main() {
  let [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') {
    printUsage()
    return
  }

  let workbenchOperation
  if (command === 'workbench') {
    const candidate = args[0]
    if (!candidate || candidate === '--help' || candidate === '-h') {
      printUsage()
      return
    }
    if (candidate.startsWith('--')) {
      // 兼容旧入口：workbench --project-root PATH <message> 等价于 workbench start。
      workbenchOperation = 'start'
    } else if (WorkbenchOperations.has(candidate)) {
      workbenchOperation = candidate
      args = args.slice(1)
    } else {
      throw new Error(`Unknown Workbench operation: ${candidate}`)
    }
    command = workbenchOperation === 'start' ? 'workbench-start' : workbenchOperation
  }

  const { flags, rest } = parseFlags(args)
  if (workbenchOperation && workbenchOperation !== 'start' && workbenchOperation !== 'list') {
    flags.session = await resolveWorkbenchSessionId(flags)
  }

  if (command === 'events') {
    const query = new URLSearchParams()
    if (optionalFlag(flags, 'after')) query.set('afterSequence', optionalFlag(flags, 'after'))
    if (optionalFlag(flags, 'session')) query.set('sessionId', optionalFlag(flags, 'session'))
    if (optionalFlag(flags, 'workspace-context')) {
      query.set('workspaceContextId', optionalFlag(flags, 'workspace-context'))
    }
    if (optionalFlag(flags, 'kind')) query.set('kinds', optionalFlag(flags, 'kind'))
    console.log(JSON.stringify(await request(`/v1/hooks/events?${query.toString()}`), null, 2))
    return
  }

  if (command === 'send') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('send_task', flags, message),
            workspaceRoot: optionalFlag(flags, 'workspace-root'),
            folderId: optionalFlag(flags, 'folder'),
            browserSiteUrl: optionalFlag(flags, 'browser-site'),
            config: buildSendConfig(flags),
            imageAttachments: buildSendImageAttachments(flags),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'plugin') {
    // plugin list | plugin install <id> | plugin enable <id> | plugin disable <id>
    const sub = rest[0]
    const pluginId = rest[1]
    const payload =
      sub === 'list'
        ? { op: 'list' }
        : sub === 'install'
          ? { op: 'install', pluginId }
          : sub === 'enable' || sub === 'disable'
            ? { op: 'set_enabled', pluginId, enabled: sub === 'enable' }
            : null
    if (!payload)
      throw new Error(
        '用法: plugin list | plugin install <id> | plugin enable <id> | plugin disable <id>'
      )
    console.log(
      JSON.stringify(
        await postHookCommand({ kind: 'plugin_op', source: 'codex', ...payload }),
        null,
        2
      )
    )
    return
  }

  if (command === 'navigate') {
    // navigate --page chat|workbench|tasks|archive|profile|usage|token-usage|settings [--tab plugins] [--focus provider]
    console.log(
      JSON.stringify(
        await postHookCommand({
          kind: 'navigate_page',
          source: 'codex',
          page: requireFlag(flags, 'page'),
          settingsTab: optionalFlag(flags, 'tab'),
          settingsFocus: optionalFlag(flags, 'focus'),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'config') {
    // config get --key chat|system | config patch --key chat|system --json '<JSON>'（顶层浅合并）
    const sub = rest[0]
    if (sub !== 'get' && sub !== 'patch') {
      throw new Error(
        "用法: config get --key chat|system | config patch --key chat|system --json '<JSON>'"
      )
    }
    console.log(
      JSON.stringify(
        await postHookCommand({
          kind: 'config_op',
          source: 'codex',
          op: sub,
          key: requireFlag(flags, 'key'),
          patch: sub === 'patch' ? JSON.parse(requireFlag(flags, 'json')) : undefined,
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'bubble') {
    // AI 动态引导气泡：
    //   bubble show --title T --body B [--anchor ID] [--options id=标签,id2=标签2] [--input] [--next] [--placement bottom]
    //   bubble wait [--bubble ID] [--timeout-ms N]   # 长轮询用户应答（点选/输入/继续/关闭）
    //   bubble hide
    const sub = rest[0]
    if (sub === 'show') {
      const optionPairs = (optionalFlag(flags, 'options') ?? '')
        .split(',')
        .map((pair) => {
          const splitAt = pair.indexOf('=')
          if (splitAt <= 0) return null
          return { id: pair.slice(0, splitAt).trim(), label: pair.slice(splitAt + 1).trim() }
        })
        .filter((option) => option && option.id && option.label)
      console.log(
        JSON.stringify(
          await postHookCommand({
            kind: 'guide_op',
            source: 'codex',
            op: 'show',
            bubble: {
              anchorId: optionalFlag(flags, 'anchor'),
              title: requireFlag(flags, 'title'),
              body: requireFlag(flags, 'body'),
              options: optionPairs.length ? optionPairs : undefined,
              allowInput: optionalBooleanFlag(flags, 'input'),
              inputPlaceholder: optionalFlag(flags, 'input-placeholder'),
              showNext: optionalBooleanFlag(flags, 'next'),
              placement: optionalFlag(flags, 'placement'),
            },
          }),
          null,
          2
        )
      )
      return
    }
    if (sub === 'wait') {
      console.log(
        JSON.stringify(
          await postHookCommand({
            kind: 'guide_op',
            source: 'codex',
            op: 'wait_result',
            bubbleId: optionalFlag(flags, 'bubble'),
            timeoutMs: optionalFlag(flags, 'timeout-ms')
              ? Number(optionalFlag(flags, 'timeout-ms'))
              : undefined,
          }),
          null,
          2
        )
      )
      return
    }
    if (sub === 'hide') {
      console.log(
        JSON.stringify(
          await postHookCommand({ kind: 'guide_op', source: 'codex', op: 'hide' }),
          null,
          2
        )
      )
      return
    }
    throw new Error('用法: bubble show|wait|hide（见 --help）')
  }

  if (command === 'pet') {
    // pet open|close|say —— say 以文字模拟用户说话，默认要求哈基米交代 Codex 指令来源，供录屏调试。
    const sub = rest[0]
    if (sub !== 'open' && sub !== 'close' && sub !== 'say')
      throw new Error(
        '用法: pet open [--locale en-US] [--onboarding] | pet close | pet say [--no-repeat] <message>'
      )
    const message = sub === 'say' ? rest.slice(1).join(' ').trim() : undefined
    if (sub === 'say' && !message) throw new Error('pet say requires a message.')
    console.log(
      JSON.stringify(
        await postHookCommand({
          kind: 'pet_op',
          source: 'codex',
          op: sub,
          locale: optionalFlag(flags, 'locale'),
          onboarding: sub === 'open' ? optionalBooleanFlag(flags, 'onboarding') : undefined,
          message,
          repeat: sub === 'say' ? (optionalBooleanFlag(flags, 'repeat') ?? true) : undefined,
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'schedule-create') {
    // schedule-create --name N --prompt P --schedule-json '<ScheduledTaskSchedule JSON>' [--workspace-root PATH] [--space system|project|browser] [--disabled]
    console.log(
      JSON.stringify(
        await postHookCommand({
          kind: 'create_scheduled_task',
          source: 'codex',
          name: requireFlag(flags, 'name'),
          prompt: requireFlag(flags, 'prompt'),
          schedule: JSON.parse(requireFlag(flags, 'schedule-json')),
          workspaceRoot: optionalFlag(flags, 'workspace-root'),
          space: optionalFlag(flags, 'space'),
          enabled: optionalBooleanFlag(flags, 'disabled') === true ? false : undefined,
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'workbench-start') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'start_workbench_session',
            source: 'codex',
            sessionId: optionalFlag(flags, 'session'),
            projectRoot: requireFlag(flags, 'project-root'),
            message,
            config: buildSendConfig(flags),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'guide') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('provide_guidance', flags, message)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'input') {
    const answer = rest.join(' ').trim()
    if (!answer) throw new Error('answer is required.')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...buildScopedCommand('provide_input', flags), answer }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'focus') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('focus_session', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'screenshot') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('capture_window', flags),
            outputDir: optionalFlag(flags, 'out-dir'),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'preview') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('show_browser_preview', flags),
            instanceId: requireFlag(flags, 'instance'),
            title: optionalFlag(flags, 'title'),
            locale: optionalFlag(flags, 'locale'),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'compact') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('compact_session', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'arm-handoff') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('arm_handoff', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'resolve-handoff') {
    const decision = rest.join(' ').trim().toLowerCase()
    if (decision !== 'approve' && decision !== 'reject')
      throw new Error('resolve-handoff requires "approve" or "reject".')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('resolve_handoff', flags),
            approved: decision === 'approve',
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'abort') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('abort_session', flags),
            reason: rest.join(' ').trim() || undefined,
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'approve' || command === 'reject') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('resolve_confirmation', flags),
            approved: command === 'approve',
            rejectionMessage: command === 'reject' ? rest.join(' ').trim() || undefined : undefined,
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'runtime') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('get_runtime_status', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'wait') {
    // 长轮询：服务端挂起直到会话空闲/待确认/待输入/超时才返回，免客户端 sleep 轮询。
    const timeoutMs = optionalFlag(flags, 'timeout-ms')
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand('wait_for_idle', flags),
            timeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'stream') {
    // SSE 实时进度流：把该会话的运行事件+心跳(带 idleMs)一行一行打印。默认遇到终态
    // (runtimeKind done/aborted/error)自动结束；--keep 保持连接；--timeout-ms 兜底超时。
    const session = requireFlag(flags, 'session')
    const keep = flags['keep'] === true || flags['keep'] === 'true'
    const timeoutFlag = optionalFlag(flags, 'timeout-ms')
    const endpoint = await resolveEndpoint()
    const controller = new AbortController()
    if (timeoutFlag) setTimeout(() => controller.abort(), Number(timeoutFlag))
    const res = await fetch(
      `${endpoint.url}/v1/hooks/stream?session=${encodeURIComponent(session)}`,
      {
        headers: { Authorization: `Bearer ${endpoint.token}`, Accept: 'text/event-stream' },
        signal: controller.signal,
      }
    ).catch((error) => {
      throw createHookClientError(
        'HOOKS_UNAVAILABLE',
        `${HooksLoginRequiredMessage} ${error.message}`
      )
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw createHookResponseError(res, body)
    }
    if (!res.body) throw new Error(`Velar hooks stream failed (${res.status}): empty body.`)
    const TerminalRuntimeKinds = new Set(['done', 'aborted', 'error'])
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let boundary
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          for (const line of block.split('\n')) {
            if (!line.startsWith('data:')) continue
            const json = line.slice(5).trim()
            if (!json) continue
            let event
            try {
              event = JSON.parse(json)
            } catch {
              continue
            }
            console.log(JSON.stringify(event))
            if (
              !keep &&
              event.type === 'event' &&
              TerminalRuntimeKinds.has(event.payload?.runtimeKind)
            ) {
              controller.abort()
              return
            }
          }
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return
      throw error
    }
    return
  }

  if (command === 'follow') {
    const sessionId = requireFlag(flags, 'session')
    const workspaceContextId = optionalFlag(flags, 'workspace-context')
    const timeoutMs = (Number(optionalFlag(flags, 'timeout')) || 180) * 1000
    const pollMs = (Number(optionalFlag(flags, 'interval')) || 2) * 1000
    const autoApprove = flags['auto-approve'] === true
    const scoped = { source: 'codex', sessionId, workspaceContextId }
    const post = (kind, extra = {}) =>
      request('/v1/hooks/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scoped, kind, ...extra }),
      }).catch(ignoreTransientHookError)
    const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`)

    const started = Date.now()
    let lastSeq = Number(optionalFlag(flags, 'after')) || 0
    let lastStatus = ''
    let idle = 0
    let sawActivity = false
    log(
      `follow session=${sessionId}${autoApprove ? ' auto-approve' : ''} timeout=${timeoutMs / 1000}s`
    )
    while (Date.now() - started < timeoutMs) {
      const q = new URLSearchParams({ afterSequence: String(lastSeq), sessionId })
      if (workspaceContextId) q.set('workspaceContextId', workspaceContextId)
      const ev = await request(`/v1/hooks/events?${q.toString()}`).catch(ignoreTransientHookError)
      let think = 0
      let out = 0
      let agentEvents = 0
      for (const e of ev?.events ?? []) {
        lastSeq = Math.max(lastSeq, e.sequence)
        const p = e.payload ?? {}
        // command.* 是 follow 自身 poll 产生的噪音，跳过、不计入活动。
        if (e.kind.startsWith('command.')) continue
        agentEvents += 1
        if (e.kind === 'execution.agent' && p.type === 'reasoning-delta') think += p.textLength || 0
        else if (e.kind === 'execution.agent' && p.type === 'text-delta') out += p.textLength || 0
        else if (e.kind === 'execution.agent' && p.type) log(`· agent/${p.type}`)
        else if (e.kind !== 'session.saved' && e.kind !== 'execution.debug') log(`· ${e.kind}`)
      }
      if (agentEvents > 0) sawActivity = true
      if (think) log(`· thinking +${think}c`)
      if (out) log(`· output +${out}c`)

      const st = await post('get_runtime_status')
      const s = st?.data ?? {}
      const sj = JSON.stringify(s)
      if (sj !== lastStatus) {
        log(
          `status running=${s.running} confirm=${s.hasPendingConfirmation} input=${s.hasPendingInput} queued=${s.queuedInputs} jobs=${s.backgroundJobs}`
        )
        lastStatus = sj
      }
      if (s.hasPendingConfirmation) {
        if (autoApprove) {
          await post('resolve_confirmation', { approved: true })
          log('⏵ auto-approved pending confirmation')
        } else {
          const approveCommand = workbenchOperation ? 'workbench approve' : 'approve'
          log(
            `⏸ PENDING CONFIRMATION — approve: node scripts/tools/velar-hooks.mjs ${approveCommand} --session ${sessionId}`
          )
        }
      }
      if (s.running) sawActivity = true
      // 只有「已见过真实活动」后，running 转 false 且无待处理交互、且本轮无新活动事件，才算结束。
      // 否则任务刚启动（execution 尚未标记 running）会被误判 idle 提前退出。
      if (
        sawActivity &&
        !s.running &&
        !s.hasPendingConfirmation &&
        !s.hasPendingInput &&
        agentEvents === 0
      ) {
        idle += 1
        if (idle >= 3) {
          log('session idle — follow done')
          break
        }
      } else {
        idle = 0
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
    return
  }

  if (command === 'status') {
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildScopedCommand('get_status', flags)),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'transcript' || command === 'debug') {
    const kind = command === 'debug' ? 'get_debug' : 'get_transcript'
    const limitFlag = optionalFlag(flags, 'limit')
    const limit = limitFlag ? Number(limitFlag) : undefined
    // debug --full：未截断完整上下文（系统提示词逐段全文/工具全表/控制面账本/各 telemetry）。
    const full = kind === 'get_debug' && optionalBooleanFlag(flags, 'full') === true
    console.log(
      JSON.stringify(
        await request('/v1/hooks/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildScopedCommand(kind, flags),
            ...(Number.isFinite(limit) ? { limit } : {}),
            ...(full ? { full: true } : {}),
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (command === 'list') {
    // 列出所有 folder（对话）+ 工作区成员（id/space/标题/消息数/活跃），用于发现成员会话 id。
    const listResult = workbenchOperation
      ? await listWorkbenchSessions(optionalFlag(flags, 'project-root'))
      : await postHookCommand({ kind: 'list_sessions' })
    console.log(JSON.stringify(listResult, null, 2))
    return
  }

  if (command === 'ping') {
    // renderer hook 桥活性探测(ping/pong 往返):不建会话、不发消息、不聚焦窗口。
    // 取代旧的「回一个字:好」send 探针;alive=false 多为 HMR 杀桥/renderer 编译错误。
    const timeoutMs = Number.parseInt(optionalFlag(flags, 'timeout-ms') ?? '', 10)
    const pingResult = await postHookCommand({
      kind: 'bridge_ping',
      ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}),
    })
    console.log(JSON.stringify(pingResult, null, 2))
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
