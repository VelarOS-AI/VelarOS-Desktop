#!/usr/bin/env node
// 用途：通过本机 Velar hooks endpoint 调试对话、工作区成员和运行态。
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

const DefaultEndpointFile = join(tmpdir(), 'velaros-hooks-endpoint.json')
const HooksLoginRequiredMessage = 'VelarOS Hooks 暂不可用，请先打开客户端并登录。'

function printUsage() {
  console.log(`Velar Hooks CLI

Folder+Session 模型：--session 既可是对话(folder)id，也可是其中某工作区(成员会话)id。
所有命令统一解析：folder id → 该对话最近活跃的工作区成员；成员 id 直接命中。
不知道 id 就先跑 list 发现；命令返回里的 resolvedSessionId / sessionFound 告诉你实际命中的成员。
命令级失败会打印 JSON(ok:false) 并以退出码 1 结束——shell 驱动可以直接看 $?。

Usage:
  node scripts/tools/velar-hooks.mjs list                                                   # 列出所有对话+成员(id/space/标题/活跃/archivedAt/executionBinding)
  node scripts/tools/velar-hooks.mjs ping [--timeout-ms N]                                   # renderer hook 桥活性探测(ping/pong 往返;零副作用,不建会话)
  node scripts/tools/velar-hooks.mjs events [--after N] [--session ID] [--kind KIND]           # 事件账;--session 同样支持 folder id
  node scripts/tools/velar-hooks.mjs send --session ID [目标空间] [发送配置] <message>          # 每次都把会话窗口带到前台聚焦（操作可见）
  node scripts/tools/velar-hooks.mjs guide --session ID <message>                              # 运行中追加引导（外部引擎会话不支持）
  node scripts/tools/velar-hooks.mjs input --session ID <answer>                              # 应答会话的"等待输入"追问（等价前端输入框回答）
  node scripts/tools/velar-hooks.mjs focus --session ID                                       # 窗口前置+把目标会话切成界面当前选中（纯界面导航，不发消息；归档对话不切）
  node scripts/tools/velar-hooks.mjs screenshot [--session ID] [--out-dir DIR]                 # 截主窗口存 PNG。省略 --session = 拍当前界面(navigate 之后必须省略,否则会被拉回聊天页)
  node scripts/tools/velar-hooks.mjs preview --session ID [--scope BROWSER_SCOPE] [--title TITLE] # 画中画观察窗;返回体 frameSource 告诉你到底会不会出帧
  node scripts/tools/velar-hooks.mjs abort --session ID [reason]                               # 返回 aborted 告诉你当时到底有没有活跃执行
  node scripts/tools/velar-hooks.mjs approve --session ID [卡片结果]                           # 批准待确认的工具调用
  node scripts/tools/velar-hooks.mjs reject --session ID [卡片结果] [reason]                   # 拒绝待确认的工具调用
  node scripts/tools/velar-hooks.mjs runtime --session ID                                      # 实时运行态（running/待确认(含卡 id/动作)/待输入/排队/后台job）
  node scripts/tools/velar-hooks.mjs wait --session ID [--timeout-ms N] [--startup-grace-ms N]  # 长轮询到空闲/待确认/待输入/超时；结论看 settleReason(completed|already-idle|never-ran|…)
  node scripts/tools/velar-hooks.mjs stream --session ID [--keep] [--timeout-ms N]            # SSE 实时进度流：运行事件+心跳(idleMs)逐行推送，默认遇终态自动结束
  node scripts/tools/velar-hooks.mjs follow --session ID [--timeout S] [--interval S] [--auto-approve]  # 实时监督循环
  node scripts/tools/velar-hooks.mjs status --session ID
  node scripts/tools/velar-hooks.mjs transcript --session ID [--limit N]
  node scripts/tools/velar-hooks.mjs debug --session ID [--limit N] [--full]                    # providerTurns（调试面板下载等价，按工作区分区）
  node scripts/tools/velar-hooks.mjs plugin list|install <id>|enable <id>|disable <id>          # 资源插件运维（headless 驱动插件市场链路；装态轮询 plugin list）
  node scripts/tools/velar-hooks.mjs mod list|enable <id>|disable <id>                          # 产品 mod 注册表（与设置页同一条激活路径；不装包、不绕签名）
  node scripts/tools/velar-hooks.mjs navigate --page settings [--tab plugins] [--focus provider]   # 主窗口页面导航（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs config get --key chat|system                               # 读配置（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs config patch --key chat --json '{"provider":"<provider-id>","model":"<model-id>"}'   # 改配置：嵌套块深合并、数组整块替换（控制面，官方账号）
  node scripts/tools/velar-hooks.mjs bubble show --title T --body B [--anchor ID] [--options a=选项A,b=选项B] [--input] [--next]  # AI 引导气泡
  node scripts/tools/velar-hooks.mjs bubble wait [--bubble ID] [--timeout-ms N]                 # 等用户应答（optionId/text/next/dismiss）
  node scripts/tools/velar-hooks.mjs bubble hide
  node scripts/tools/velar-hooks.mjs pet open [--locale en-US] [--onboarding] | pet close | pet say [--no-repeat] <message>  # 召唤/收回/模拟用户语音
  node scripts/tools/velar-hooks.mjs schedule-create --name N --prompt P --schedule-json '<JSON>' [--space system|project|browser] [--workspace-root PATH] [--browser-url URL] [发送配置] [--disabled]
  node scripts/tools/velar-hooks.mjs governance status [--session ID]                          # 治理生效配置+实验臂反查（+该会话 epoch 账）
  node scripts/tools/velar-hooks.mjs governance set-arm A3-adaptive [--overrides-json '<JSON>'] # 切实验臂（落盘+推给运行中治理器；只对新会话生效）
  node scripts/tools/velar-hooks.mjs governance reset                                          # 治理配置清回全默认
  node scripts/tools/velar-hooks.mjs compact --session ID                                    # 测试驱动:跑一次内部上下文压缩循环（手动压缩功能已移除,headless 验证压缩链路）
  node scripts/tools/velar-hooks.mjs arm-handoff --session ID                                  # 测试驱动：直接布防转交建议卡（绕过降级判定）
  node scripts/tools/velar-hooks.mjs resolve-handoff --session ID approve|reject               # 等价点击转交卡「开新会话续跑/暂不」

目标空间（send，只在 --session 指向的会话**不存在**、需要新建时生效；已存在的会话按它自己的空间跑）:
  --space ID              产品空间 id（合法值由宿主注册表决定，传错时错误信息会把全表列出来）
  --workspace-root PATH   项目根（binding=root 的空间用它绑定目录）
  --browser-site URL      站点（binding=site 的空间用它绑定站点）
  --engine ID             外部 agent 引擎 id；**engine 空间必填**，且必须配 --workspace-root
                          （engine 空间 Velar 侧零工具注入，没有引擎绑定建出来的就是空壳会话）
  --folder ID             把新成员追加进这个已存在的对话（一个对话多个工作区成员）
  --image a.png,b.png     图片输入（等价 composer 贴图，最多 4 张）
  受门控的空间（game / engine）在门关着时 send 直接判 SPACE_UNAVAILABLE 并给出补救命令，
  不再回 ok:true 造一条永远不起跑的会话；放行时返回体带 space + spaceAvailability。

发送配置（send / schedule-create，等价 UI composer 的选择，省略则用上下文默认）:
  --reasoning off|low|medium|high|ultra   思考力度 5 档
  --run-profile tiny|compact|balanced|expanded|auto   运行模式
  --model ID                              指定模型
  --provider ID                           指定 provider
  --prompt-features a,b,c                  逗号分隔的提示词特性
  --skills a,b                             选中技能 id（等价 / 选择;消息文本即 $ARGUMENTS 参数）
  --goal-mode / --no-goal-mode            目标导向模式开关
  --pure-chat / --no-pure-chat            纯聊天模式开关

卡片结果（approve / reject；省略时主进程按当前挂起卡的**真实动作面**补一条同向的无载荷动作）:
  reject 的理由（末尾位置参数）与自动补的卡结果**并存**：理由随卡结果进同一个信封下发，
  逐卡 message 缺席时由信封级理由兜底 —— 所以 `reject --session S "理由"` 这个简写就是对的。
  补不出来的卡（卡上没有同向动作 / 那条动作要用户填值）逐张列在回执的 uncoveredCards 里。
  --card ID[,ID2]         目标卡 id —— 从 runtime 返回的 pendingConfirmation.userActionCards[].id 读
  --action-kind KIND      卡片动作 kind；省略时主进程按该卡动作面解析（别自己猜默认值）
  --card-values '<JSON>'  submit_form / submit_input 的字段值
  --cards-json '<JSON>'   完整 cardResults 数组（上面几个表达不了时的逃生口）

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

/**
 * 打印命令结果并把**命令级失败**变成非零退出码。
 *
 * 判据：网关把校验拒绝与派发异常都包成 HTTP 200 + `ok:false` 正常返回（这样调用方总能拿到
 * 结构化错误），于是「approve 一个没有待确认的会话」这类失败在 shell 里长得和成功一模一样。
 * 按 $? 判断的自动化会把失败当成功往下跑，这是最坏的一种沉默。
 */
function printCommandResult(body) {
  console.log(JSON.stringify(body, null, 2))
  if (body && body.ok === false) {
    const code = body.error?.code ?? 'UNKNOWN'
    console.error(`hook 命令失败 [${code}]: ${body.error?.message ?? '(无错误信息)'}`)
    process.exitCode = 1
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
    ...(message ? { message } : {}),
  }
}

/**
 * approve / reject 的 cardResults（等价点卡片上的具体动作按钮）。
 *
 * 省略时刻意不在这里编一个：主进程按**当前真实挂起卡**的动作面补一条同向的无载荷动作，
 * CLI 猜不到卡 id 也猜不到它支持哪些动作。要点具体动作或填表单值时才用这几个 flag 显式给。
 *
 * `--action-kind` 也一样**不给默认值**：这里曾写死「批准→acknowledge / 拒绝→reject」，而真实
 * 卡型远不止这两种（插件卡的批准位是 enable_prompt_features、preset 确认卡没有 reject），
 * 默认值于是指向一条卡上根本没有的按钮。省略时交主进程按该卡的动作面解析——那边有卡面，
 * 这边没有。
 */
function buildCardResults(flags, approved) {
  const cardsJson = optionalFlag(flags, 'cards-json')
  if (cardsJson) {
    const parsed = JSON.parse(cardsJson)
    if (!Array.isArray(parsed)) throw new Error('--cards-json 必须是 cardResults 数组。')
    return parsed
  }
  const cardIds = (optionalFlag(flags, 'card') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const actionKindFlag = optionalFlag(flags, 'action-kind')
  const valuesJson = optionalFlag(flags, 'card-values')
  if (!cardIds.length) {
    if (actionKindFlag || valuesJson) {
      throw new Error(
        '--action-kind / --card-values 需要配合 --card <CARD_ID>。卡 id 在 runtime 的返回里：' +
          'node scripts/tools/velar-hooks.mjs runtime --session <ID> → pendingConfirmation.userActionCards[].id'
      )
    }
    return undefined
  }
  const values = valuesJson ? JSON.parse(valuesJson) : undefined
  return cardIds.map((cardId) => ({
    cardId,
    ...(actionKindFlag ? { actionKind: actionKindFlag } : {}),
    approved,
    ...(values ? { values } : {}),
  }))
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

/** 流的终态判据：跑完 / 被中止 / 出错。 */
const TerminalRuntimeKinds = new Set(['done', 'aborted', 'error'])

/**
 * SSE 事件是不是终态。
 *
 * 两种形状都要认：Solo 会话的终态同时出现在 `execution.agent`（type=runtime，判别位被提到
 * 顶层的 runtimeKind）与 `execution.state`；外部引擎会话**只走 execution.state**（它的终态由
 * 引擎协调器直接推给流桥，没有对应的 agent 事件）。只认前者的话，engine 会话的 stream 会一直
 * 心跳到超时。
 */
function isTerminalStreamEvent(event) {
  const payload = event.payload ?? {}
  if (event.hookKind === 'execution.agent') return TerminalRuntimeKinds.has(payload.runtimeKind)
  if (event.hookKind === 'execution.state') return TerminalRuntimeKinds.has(payload.kind)
  return false
}

function postHookCommand(command) {
  return request('/v1/hooks/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  })
}

async function main() {
  let [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') {
    printUsage()
    return
  }

  const { flags, rest } = parseFlags(args)

  if (command === 'events') {
    const query = new URLSearchParams()
    if (optionalFlag(flags, 'after')) query.set('afterSequence', optionalFlag(flags, 'after'))
    if (optionalFlag(flags, 'session')) query.set('sessionId', optionalFlag(flags, 'session'))
    if (optionalFlag(flags, 'kind')) query.set('kinds', optionalFlag(flags, 'kind'))
    console.log(JSON.stringify(await request(`/v1/hooks/events?${query.toString()}`), null, 2))
    return
  }

  if (command === 'send') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('send_task', flags, message),
        workspaceRoot: optionalFlag(flags, 'workspace-root'),
        // 目标空间：只在会话不存在需要新建时生效。合法值不在这里抄一份闭集——宿主注册表是
        // 单源，传错时网关的错误信息会把全表列出来（CLI 抄一份必然随新空间漂）。
        space: optionalFlag(flags, 'space'),
        engineId: optionalFlag(flags, 'engine'),
        folderId: optionalFlag(flags, 'folder'),
        browserSiteUrl: optionalFlag(flags, 'browser-site'),
        config: buildSendConfig(flags),
        imageAttachments: buildSendImageAttachments(flags),
      })
    )
    return
  }

  if (command === 'mod') {
    // mod list | mod enable <id> | mod disable <id>
    // 与设置页同一条 ModService 激活路径：只开关已装 mod，不装包、不绕签名。
    const sub = rest[0]
    const modId = rest[1]
    const payload =
      sub === 'list'
        ? { op: 'list' }
        : sub === 'enable' || sub === 'disable'
          ? { op: 'set_enabled', modId, enabled: sub === 'enable' }
          : null
    if (!payload) throw new Error('用法: mod list | mod enable <id> | mod disable <id>')
    if (payload.op === 'set_enabled' && !modId)
      throw new Error('mod enable/disable 需要 mod id（先跑 mod list 看清单）。')
    printCommandResult(await postHookCommand({ kind: 'mod_op', source: 'codex', ...payload }))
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
    printCommandResult(await postHookCommand({ kind: 'plugin_op', source: 'codex', ...payload }))
    return
  }

  if (command === 'navigate') {
    // navigate --page chat|tasks|archive|profile|token-usage|settings [--tab plugins] [--focus provider]
    // 页面名与主进程 validPages 单源一致；传错时错误信息会把全表列出来。
    printCommandResult(
      await postHookCommand({
        kind: 'navigate_page',
        source: 'codex',
        page: requireFlag(flags, 'page'),
        settingsTab: optionalFlag(flags, 'tab'),
        settingsFocus: optionalFlag(flags, 'focus'),
      })
    )
    return
  }

  if (command === 'config') {
    // config get --key chat|system | config patch --key chat|system --json '<JSON>'
    // （嵌套对象递归合并、数组与标量整块替换：改深层一个键不会把同块兄弟键打回默认值）
    const sub = rest[0]
    if (sub !== 'get' && sub !== 'patch') {
      throw new Error(
        "用法: config get --key chat|system | config patch --key chat|system --json '<JSON>'"
      )
    }
    printCommandResult(
      await postHookCommand({
        kind: 'config_op',
        source: 'codex',
        op: sub,
        key: requireFlag(flags, 'key'),
        patch: sub === 'patch' ? JSON.parse(requireFlag(flags, 'json')) : undefined,
      })
    )
    return
  }

  if (command === 'governance') {
    // 上下文治理实验臂控制（B3 测量矩阵）：
    //   governance status [--session ID]                      # 生效配置 + 反查臂名 + 该会话 epoch 账
    //   governance set-arm A3-adaptive [--overrides-json '<JSON>'] [--invalidate-session ID]
    //   governance reset [--invalidate-session ID]            # 清回全默认
    // 注意：切臂只对**新会话**生效（半程换配置会让同一本账本前后两套规则治理）。
    const sub = rest[0]
    if (sub !== 'status' && sub !== 'set-arm' && sub !== 'reset') {
      throw new Error(
        "用法: governance status [--session ID] | governance set-arm <臂名> [--overrides-json '<JSON>'] | governance reset"
      )
    }
    const overridesJson = flags['overrides-json']
    printCommandResult(
      await postHookCommand({
        kind: 'governance_op',
        source: 'codex',
        op: sub === 'set-arm' ? 'set_arm' : sub,
        arm: sub === 'set-arm' ? rest[1] : undefined,
        overrides: overridesJson ? JSON.parse(overridesJson) : undefined,
        sessionId: flags.session,
        invalidateSessionId: flags['invalidate-session'],
      })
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
      printCommandResult(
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
        })
      )
      return
    }
    if (sub === 'wait') {
      printCommandResult(
        await postHookCommand({
          kind: 'guide_op',
          source: 'codex',
          op: 'wait_result',
          bubbleId: optionalFlag(flags, 'bubble'),
          timeoutMs: optionalFlag(flags, 'timeout-ms')
            ? Number(optionalFlag(flags, 'timeout-ms'))
            : undefined,
        })
      )
      return
    }
    if (sub === 'hide') {
      printCommandResult(await postHookCommand({ kind: 'guide_op', source: 'codex', op: 'hide' }))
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
    printCommandResult(
      await postHookCommand({
        kind: 'pet_op',
        source: 'codex',
        op: sub,
        locale: optionalFlag(flags, 'locale'),
        onboarding: sub === 'open' ? optionalBooleanFlag(flags, 'onboarding') : undefined,
        message,
        repeat: sub === 'say' ? (optionalBooleanFlag(flags, 'repeat') ?? true) : undefined,
      })
    )
    return
  }

  if (command === 'schedule-create') {
    // schedule-create --name N --prompt P --schedule-json '<ScheduledTaskSchedule JSON>'
    //   [--space system|project|browser] [--workspace-root PATH] [--browser-url URL] [发送配置] [--disabled]
    // --browser-url 对 browser 空间是**必填**（服务端会拒绝没有 URL 的浏览器定时任务）；
    // 发送配置持久化到每次定时执行，跑分要固定模型就在这里给。
    printCommandResult(
      await postHookCommand({
        kind: 'create_scheduled_task',
        source: 'codex',
        name: requireFlag(flags, 'name'),
        prompt: requireFlag(flags, 'prompt'),
        schedule: JSON.parse(requireFlag(flags, 'schedule-json')),
        workspaceRoot: optionalFlag(flags, 'workspace-root'),
        browserUrl: optionalFlag(flags, 'browser-url'),
        space: optionalFlag(flags, 'space'),
        config: buildSendConfig(flags),
        enabled: optionalBooleanFlag(flags, 'disabled') === true ? false : undefined,
      })
    )
    return
  }

  if (command === 'guide') {
    const message = rest.join(' ').trim()
    if (!message) throw new Error('message is required.')
    printCommandResult(
      await postHookCommand(buildScopedCommand('provide_guidance', flags, message))
    )
    return
  }

  if (command === 'input') {
    const answer = rest.join(' ').trim()
    if (!answer) throw new Error('answer is required.')
    printCommandResult(
      await postHookCommand({ ...buildScopedCommand('provide_input', flags), answer })
    )
    return
  }

  if (command === 'focus') {
    printCommandResult(await postHookCommand(buildScopedCommand('focus_session', flags)))
    return
  }

  if (command === 'screenshot') {
    // --session 可省：省略 = 拍当前界面（不聚焦、不选会话）。带会话截图会走窗口先行，
    // 而窗口先行必然把主窗口拉回聊天页——所以 navigate 到设置/插件市场/任务/归档之后
    // 想自证界面，必须省略 --session。
    printCommandResult(
      await postHookCommand({
        kind: 'capture_window',
        source: 'codex',
        sessionId: optionalFlag(flags, 'session'),
        outputDir: optionalFlag(flags, 'out-dir'),
      })
    )
    return
  }

  if (command === 'preview') {
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('show_browser_preview', flags),
        browserScopeId: optionalFlag(flags, 'scope'),
        title: optionalFlag(flags, 'title'),
        locale: optionalFlag(flags, 'locale'),
      })
    )
    return
  }

  if (command === 'compact') {
    printCommandResult(await postHookCommand(buildScopedCommand('compact_session', flags)))
    return
  }

  if (command === 'arm-handoff') {
    printCommandResult(await postHookCommand(buildScopedCommand('arm_handoff', flags)))
    return
  }

  if (command === 'resolve-handoff') {
    const decision = rest.join(' ').trim().toLowerCase()
    if (decision !== 'approve' && decision !== 'reject')
      throw new Error('resolve-handoff requires "approve" or "reject".')
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('resolve_handoff', flags),
        approved: decision === 'approve',
      })
    )
    return
  }

  if (command === 'abort') {
    // 返回体的 aborted 才是结论：false = 当时根本没有活跃执行（打错会话/早就跑完了）。
    // reason 只进 hook 事件账，不会送给模型——要让模型知道为什么被打断请用 guide。
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('abort_session', flags),
        reason: rest.join(' ').trim() || undefined,
      })
    )
    return
  }

  if (command === 'approve' || command === 'reject') {
    const approved = command === 'approve'
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('resolve_confirmation', flags),
        approved,
        rejectionMessage: !approved ? rest.join(' ').trim() || undefined : undefined,
        cardResults: buildCardResults(flags, approved),
      })
    )
    return
  }

  if (command === 'runtime') {
    printCommandResult(await postHookCommand(buildScopedCommand('get_runtime_status', flags)))
    return
  }

  if (command === 'wait') {
    // 长轮询：服务端挂起直到会话空闲/待确认/待输入/超时才返回，免客户端 sleep 轮询。
    // 结论位是 settleReason：completed(这次等待里跑完的) / already-idle(等待开始前就已跑完)
    // / never-ran(从未起跑——发错会话、桥断了) / pending-user / timeout / session-not-found。
    // 只看 running=false 或 observedRunning=false 会把前两格和第三格混成一件事。
    // --timeout-ms 是总预算（启动宽限也被它钳住）；确认空闲用 --startup-grace-ms 0 立刻取结论。
    const timeoutMs = optionalFlag(flags, 'timeout-ms')
    const startupGraceMs = optionalFlag(flags, 'startup-grace-ms')
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand('wait_for_idle', flags),
        timeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
        startupGraceMs: startupGraceMs ? Number(startupGraceMs) : undefined,
      })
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
            if (!keep && event.type === 'event' && isTerminalStreamEvent(event)) {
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
    const timeoutMs = (Number(optionalFlag(flags, 'timeout')) || 180) * 1000
    const pollMs = (Number(optionalFlag(flags, 'interval')) || 2) * 1000
    const autoApprove = flags['auto-approve'] === true
    const post = (kind, extra = {}) =>
      postHookCommand({ source: 'codex', sessionId, kind, ...extra }).catch(
        ignoreTransientHookError
      )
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
          // 批准结果必须看：命令级失败走 HTTP 200 + ok:false，不看就会打出一行"已批准"
          // 而实际上被平台层拒了（如卡片已过期），后面的等待再也等不到东西。
          const approval = await post('resolve_confirmation', { approved: true })
          if (approval?.ok === false) {
            log(`⚠ auto-approve 被拒: [${approval.error?.code}] ${approval.error?.message}`)
          } else {
            log(
              `⏵ auto-approved pending confirmation (cards=${approval?.data?.cardResultCount ?? 0})`
            )
          }
        } else {
          log(
            `⏸ PENDING CONFIRMATION — approve: node scripts/tools/velar-hooks.mjs approve --session ${sessionId}`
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
    printCommandResult(await postHookCommand(buildScopedCommand('get_status', flags)))
    return
  }

  if (command === 'transcript' || command === 'debug') {
    const kind = command === 'debug' ? 'get_debug' : 'get_transcript'
    const limitFlag = optionalFlag(flags, 'limit')
    const limit = limitFlag ? Number(limitFlag) : undefined
    // debug --full：未截断完整上下文（系统提示词逐段全文/工具全表/控制面账本/各 telemetry）。
    const full = kind === 'get_debug' && optionalBooleanFlag(flags, 'full') === true
    printCommandResult(
      await postHookCommand({
        ...buildScopedCommand(kind, flags),
        ...(Number.isFinite(limit) ? { limit } : {}),
        ...(full ? { full: true } : {}),
      })
    )
    return
  }

  if (command === 'list') {
    // 列出所有 folder（对话）+ 工作区成员（id/space/标题/消息数/活跃/归档态/执行体绑定），
    // 用于发现成员会话 id 以及提前看出「这条对话是归档的 / 由外部引擎执行」。
    printCommandResult(await postHookCommand({ kind: 'list_sessions' }))
    return
  }

  if (command === 'ping') {
    // renderer hook 桥活性探测(ping/pong 往返):不建会话、不发消息、不聚焦窗口。
    // 取代旧的「回一个字:好」send 探针;alive=false 多为 HMR 杀桥/renderer 编译错误。
    const timeoutMs = Number.parseInt(optionalFlag(flags, 'timeout-ms') ?? '', 10)
    printCommandResult(
      await postHookCommand({
        kind: 'bridge_ping',
        ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}),
      })
    )
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
