import { homedir } from 'node:os'
import { parse, resolve } from 'node:path'

import { isBoolean, isNonBlankString, isPlainObject, isTrue } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { currentPlatform } from '@velaros-ai/core/platform'
import type {
  ApprovalDecision,
  OperationContext,
  ToolConfirmationDecisionOptions,
} from '@velaros-ai/kernel'
import type { CodeRunnerApi } from '@velaros-ai/script'
import type { VelarosRuntime, VelarosRuntimeOptions, VelarosSession } from '@velaros-ai/velaros'
import {
  createCapabilityModule,
  createRuntime,
  createShellCapabilityModule,
} from '@velaros-ai/velaros'
import {
  type BrowserOperationContext,
  browserOperations,
  cdpOperations,
  createBrowserLoginGate,
  devtoolsOperations,
} from '@velaros-ai/velaros/browser'
import {
  VelarBrowserModule,
  VelarCdpModule,
  VelarDevtoolsModule,
} from '@velaros-ai/velaros/browser/contracts'
import { fileOperations } from '@velaros-ai/velaros/files'
import { VelarFilesModule } from '@velaros-ai/velaros/files/contracts'
import { createLocalFilePort } from '@velaros-ai/velaros/files/local'
import { imageOperations } from '@velaros-ai/velaros/images'
import { VelarImagesModule } from '@velaros-ai/velaros/images/contracts'
import { createLocalImagePort } from '@velaros-ai/velaros/images/local'
import { officeOperations, type OfficeSpacePort } from '@velaros-ai/velaros/office'
import { VelarOfficeModule } from '@velaros-ai/velaros/office/contracts'
import { projectCapabilityPorts } from '@velaros-ai/velaros/project'
import { sessionsOperations } from '@velaros-ai/velaros/sessions'
import { VelarSessionsModule } from '@velaros-ai/velaros/sessions/contracts'
import type { ShellSpacePort } from '@velaros-ai/velaros/shell'
import { webOperations } from '@velaros-ai/velaros/web'
import { VelarWebModule } from '@velaros-ai/velaros/web/contracts'

import type {
  ConversationControlOptions,
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'

import { LoginConfirmation } from './ConversationInteractions'

/** 工作区装配和空闲控制的资源所有权。 */
interface WorkspaceSessionApi {
  /** 打开可执行模型与工作区操作的主会话。 */
  open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle>
  /** 打开无模型的持久状态控制会话。 */
  openControl(options: ConversationControlOptions): Promise<ConversationWorkspaceHandle>
}

/**
 * 每轮都会用到的模块：合同直接附进运行说明，模型不必先 list / describe。模块在每个会话里都挂着、随时能 import，
 * 常驻的只是各工作区自己的主要模块；没挂载的由 Platform 忽略。
 * 交互模块处处常驻：向用户提问、给选项或表单是对话里的日常动作，现查用法会白跑几轮；小部件同理，
 * 不常驻模型就想不起能直接画图。项目会话常驻项目、文件与命令；系统会话常驻本机文件与命令——不常驻模型就拿命令改
 * 配置文件，编码与换行守不住、改错了也撤不回；浏览器会话只常驻浏览器，开发者工具与 CDP 用得少，要用时再查。
 */
function residentModules(
  workspace: 'project' | 'system' | 'browser'
): NonNullable<VelarosRuntimeOptions['residentModules']> {
  const everywhere = [{ module: 'velaros:interaction' }, { module: 'velaros:widget' }]
  switch (workspace) {
    case 'browser':
      return [{ module: 'velaros:browser' }, ...everywhere]
    case 'project':
      return [
        { module: 'velaros:project' },
        { module: 'velaros:files' },
        { module: 'velaros:shell' },
        ...everywhere,
      ]
    case 'system':
      return [{ module: 'velaros:files' }, { module: 'velaros:shell' }, ...everywhere]
  }
}

export class WorkspaceSession implements WorkspaceSessionApi {
  public constructor(
    private readonly runner: CodeRunnerApi,
    private readonly shells: ShellHostRegistryApi
  ) {}

  /**
   * 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。
   * 命令借用应用共用的宿主：这一轮起的后台任务在运行结束后接着跑，关闭时不释放宿主。
   * 项目会话的 shell 在项目根里跑；系统会话没有项目根，shell 在它的系统工作区里跑，不挂项目模块，
   * 改本机文件挂 velaros:files。
   * 每个会话都挂浏览器、开发者工具与 CDP 三件能力：浏览器会话操作的是界面上这个会话的受控页面，
   * 别的会话操作外部浏览器里它自己的标签页。
   */
  public async open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle> {
    options.signal.throwIfAborted()
    const root = options.workspace
    const shellRoot = root ?? options.shellRoot
    const memory = options.memory
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    // 审批选项（危险命令的操作身份与风险）或登录墙的标记随请求交给交互卡；回答是卡上给的 { approved, reason }
    const decide = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions | typeof LoginConfirmation
    ): Promise<ApprovalDecision> => {
      // 「从不询问」档连危险命令也直接放行；登录墙要用户自己去登录，照常弹卡
      if (options.confirmationMode === 'never-ask' && detail !== LoginConfirmation)
        return { approved: true, message: null }
      if (!session) throw new AppError('UNAVAILABLE', '会话尚未就绪。')
      const answer = await session.request('confirmation', message, signal, detail)
      const approved = isBoolean(answer) ? answer : isPlainObject(answer) && isTrue(answer.approved)
      const reason = isPlainObject(answer) && isNonBlankString(answer.reason) ? answer.reason : null
      return { approved, message: approved ? null : reason }
    }
    const confirm = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions
    ): Promise<void> => {
      const decision = await decide(message, signal, detail)
      if (!decision.approved)
        throw new AppError(
          'PERMISSION',
          decision.message ? `用户拒绝了此操作：${decision.message}` : '用户拒绝了此操作。'
        )
    }
    try {
      const modules: Array<NonNullable<VelarosRuntimeOptions['modules']>[number]> = []
      if (shellRoot) {
        const shell = this.shells.host(
          shellRoot,
          options.sandbox ? 'workspace-write' : 'danger-full-access'
        )
        // 系统会话里模型写的路径：`~` 展开到家目录，相对路径相对系统工作区。
        const resolveSystemPath = (path: string) =>
          resolve(shellRoot, currentPlatform.normalizeUserPathInput(path, homedir()))
        // 项目里命令的工作目录钳在项目内、按项目排队，确认文案说「当前项目」；系统会话的工作目录可以是本机任何目录，
        // 确认文案说在哪个目录跑、按系统命令分类。
        const port: ShellSpacePort = root
          ? projectCapabilityPorts.shell({ ...shell, getRootPath: () => shellRoot }, options.signal)
          : {
              ...shell,
              resolveCwd: async (cwd) => resolveSystemPath(cwd ?? '.'),
              commandPolicy: (cwd) => ({
                scopeLabel: cwd ? resolveSystemPath(cwd) : '系统工作区',
                riskScope: 'system-command:dangerous',
              }),
            }
        // 办公文档（Word、PPT、Excel、PDF、转 Markdown）：LibreOffice、LaTeX、MarkItDown 经同一个宿主按原生 argv 跑。
        // 项目里路径相对项目根、出不了项目；系统会话里按上面的换算，整台机器都是它的根。
        const office: OfficeSpacePort = {
          getRootPath: () => root ?? parse(shellRoot).root,
          inspectEnvironment: async (commands) => ({
            commands: (await shell.inspectEnvironment(commands)).commands,
          }),
          runCommand: (command, commandOptions) =>
            shell.runCommand([command.file, ...command.args].join(' '), {
              cwd: commandOptions.cwd,
              timeoutMs: commandOptions.timeoutMs,
              maxOutputChars: commandOptions.maxOutputChars,
              nativeCommand: command,
            }),
        }
        if (!root) office.resolvePath = resolveSystemPath
        modules.push(
          createShellCapabilityModule({
            instanceId: shellRoot,
            shell: port,
            // 前台命令跑着时的输出画到脚本卡上，跑完换成结果。
            output: (output) => options.showCommandOutput(output),
            approval: {
              awaitConfirmation: (message, signal = options.signal, detail) =>
                confirm(message, signal, detail),
              awaitConfirmationDecision: (message, signal = options.signal, detail) =>
                decide(message, signal, detail),
            },
          }),
          createCapabilityModule({
            surface: VelarOfficeModule,
            implementation: officeOperations,
            instanceId: shellRoot,
            // 只读的预览与转 Markdown 经 recordEffect 记成没有效果，不算写入
            context: (call) => ({
              abortSignal: call.signal,
              office,
              recordEffect: call.recordEffect,
            }),
          })
        )
        // 系统会话读改本机文件走 velaros:files（保留编码与换行、整次能撤回），看图走 velaros:images（图跟在结果后面交给模型）。
        // 项目会话的这两件由 Platform 在项目内核上挂（见下面的 project）。
        if (!root) {
          const files = createLocalFilePort({ resolvePath: resolveSystemPath })
          const images = createLocalImagePort({ resolvePath: resolveSystemPath })
          modules.push(
            createCapabilityModule({
              surface: VelarFilesModule,
              implementation: fileOperations,
              instanceId: shellRoot,
              context: (call) => ({ abortSignal: call.signal, files }),
            }),
            createCapabilityModule({
              surface: VelarImagesModule,
              implementation: imageOperations,
              instanceId: shellRoot,
              context: (call) => ({
                abortSignal: call.signal,
                images,
                attachImage: (image) => call.attach({ type: 'image-data', ...image }),
              }),
            })
          )
        }
      }
      // 网上查资料：搜索、把网页读成文字，跑在不显示的页面里；每个会话都挂，要用时 import。
      const web = options.web
      if (web)
        modules.push(
          createCapabilityModule({
            surface: VelarWebModule,
            implementation: webOperations,
            instanceId: 'web',
            context: (call) => ({ abortSignal: call.signal, web }),
          })
        )
      // 同一个对话里的会话互相交活、传话：每个会话都挂，要用时 import。
      const sessions = options.sessions
      if (sessions)
        modules.push(
          createCapabilityModule({
            surface: VelarSessionsModule,
            implementation: sessionsOperations,
            instanceId: 'sessions',
            context: (call) => ({ abortSignal: call.signal, sessions }),
          })
        )
      const browser = options.browser
      if (browser) {
        // 登录墙门控一轮一份：同一个站点这一轮最多问一次，问过之后批准还是拒绝都不再拦。
        const gate = createBrowserLoginGate({
          requestLoginCompletion: ({ message }) =>
            decide(message, options.signal, LoginConfirmation),
        })
        const mount = (call: OperationContext): BrowserOperationContext => ({
          abortSignal: call.signal,
          browser: gate.wrap(browser.port(call.signal)),
          attachImage: (image) => call.attach({ type: 'image-data', ...image }),
        })
        const instanceId = options.sessionId
        modules.push(
          createCapabilityModule({
            surface: VelarBrowserModule,
            implementation: browserOperations,
            instanceId,
            context: mount,
          }),
          createCapabilityModule({
            surface: VelarDevtoolsModule,
            implementation: devtoolsOperations,
            instanceId,
            context: mount,
          }),
          createCapabilityModule({
            surface: VelarCdpModule,
            implementation: cdpOperations,
            instanceId,
            context: mount,
          })
        )
      }
      const hostEnvironment = options.environment
      const environment = (): Readonly<Record<string, string>> => {
        const entries: Record<string, string> = { ...hostEnvironment?.() }
        if (browser) Object.assign(entries, browser.environment())
        const cwd = root ?? shellRoot
        if (cwd) {
          entries.cwd = cwd
          entries.workspace = root
            ? 'project; paths confined to cwd'
            : 'system; paths relative to cwd'
          entries.home = homedir()
        }
        return entries
      }
      runtime = await createRuntime({
        runner: this.runner,
        workspace: root,
        // 项目会话在同一个项目内核上另挂问代码（定义、引用、诊断）与看项目里的图；系统会话没有工作区，这一项不起作用。
        project: { code: true, images: true },
        instructions: options.instructions,
        residentModules: residentModules(
          browser?.mode === 'embedded' ? 'browser' : root ? 'project' : 'system'
        ),
        // 每帧带上浏览器当前页面（外部浏览器进了站点才有），模型不用先查就知道页面翻到了哪里。
        environment,
        dataDir: options.dataDir,
        model: options.model,
        modules,
        // 子任务用 Platform 的默认配置 worker：与主会话同一个模型、同一套模块。系统会话没有工作区，
        // Platform 不会默认打开，这里明说
        agents: true,
        widgets: { show: (widget) => options.showWidget(widget) },
        search: false,
        memory: memory ? () => memory : false,
        authorize: async (invocation, descriptor, signal) => {
          options.signal.throwIfAborted()
          if (
            descriptor.effects === 'write' &&
            options.confirmationMode === 'ask-every-time' &&
            ['velaros:project', 'velaros:shell'].includes(invocation.binding.moduleId)
          ) {
            await confirm(
              `${invocation.binding.moduleId}.${invocation.operation}\n${JSON.stringify(invocation.input)}`,
              signal
            )
          }
        },
      })
      options.signal.throwIfAborted()
      session = await runtime.openSession(options.sessionId)
      const owner = runtime
      return {
        session,
        trace: (query) => owner.trace(options.sessionId, query),
        close: () => owner.close(),
      }
    } catch (error) {
      await runtime?.close()
      throw error
    }
  }

  /** 空闲笔记控制只打开绑定工作区的存储；不配置模型或业务操作。 */
  public async openControl(
    options: ConversationControlOptions
  ): Promise<ConversationWorkspaceHandle> {
    const runtime = await createRuntime({
      runner: this.runner,
      ...options,
      project: false,
      agents: false,
      search: false,
      memory: false,
      context: { maintenance: false },
    })
    try {
      return {
        session: await runtime.openSession(options.sessionId),
        trace: (query) => runtime.trace(options.sessionId, query),
        close: () => runtime.close(),
      }
    } catch (error) {
      await runtime.close()
      throw error
    }
  }
}
