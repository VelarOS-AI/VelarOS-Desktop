import { homedir } from 'node:os'
import { parse, resolve } from 'node:path'

import type { VelarosRuntime, VelarosRuntimeOptions, VelarosSession } from '@velaros-ai/velaros'
import {
  createCapabilityModule,
  createNodeCompletionValidationHost,
  createNodeExecutionEnvironment,
  createRuntime,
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
import { computerOperations, type ComputerSpacePort } from '@velaros-ai/velaros/computer'
import { VelarComputerModule } from '@velaros-ai/velaros/computer/contracts'
import {
  isBoolean,
  isNonBlankString,
  isPlainObject,
  isTrue,
  stringifyPretty,
  toNullable,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import {
  type FeaturesOperationContext,
  featuresOperations,
  VelarFeaturesModule,
} from '@velaros-ai/velaros/features'
import { imageOperations } from '@velaros-ai/velaros/images'
import { VelarImagesModule } from '@velaros-ai/velaros/images/contracts'
import { createLocalImagePort } from '@velaros-ai/velaros/images/local'
import type {
  ApprovalDecision,
  OperationContext,
  OperationModuleDefinition,
  ToolConfirmationDecisionOptions,
} from '@velaros-ai/velaros/kernel'
import type { MarkItDownLaunchSpec } from '@velaros-ai/velaros/office'
import { officeOperations, type OfficeSpacePort } from '@velaros-ai/velaros/office'
import {
  VelarMarkitdownModule,
  VelarOfficeDocumentsModule,
} from '@velaros-ai/velaros/office/contracts'
import { VelarCodeModule, VelarProjectModule } from '@velaros-ai/velaros/project/contracts'
import type { CodeRunnerApi } from '@velaros-ai/velaros/script'
import { sessionsOperations } from '@velaros-ai/velaros/sessions'
import { VelarSessionsModule } from '@velaros-ai/velaros/sessions/contracts'
import {
  createSkillSession,
  skillComposition,
  type SkillRegistryApi,
  type SkillSessionApi,
  type SkillsOperationContext,
  skillsOperations,
} from '@velaros-ai/velaros/skills'
import { VelarSkillsModule } from '@velaros-ai/velaros/skills/contracts'
import { webOperations } from '@velaros-ai/velaros/web'
import { VelarWebModule } from '@velaros-ai/velaros/web/contracts'

import {
  inferWorkspaceSpaceFromBindings,
  spaceRegistry,
} from '../../../shared/capabilities/DesktopCapabilityScopeDescriptors'
import { AgentFeedbackCapability } from '../../domain/rules/AgentFeedbackCapability'
import type {
  ConversationControlOptions,
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'
import { WorkspaceCompletionArtifacts } from '../../infrastructure/storage/WorkspaceCompletionArtifacts'
import { createWorkspaceProjectResolver } from '../../infrastructure/storage/WorkspaceProjectResolver'
import { createAgentConsoleModule } from '../services/AgentConsoleService'
import type { FeatureService } from '../services/FeatureService'
import { confirmSessionCreation } from '../services/SessionPeersService'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'

import { LoginConfirmation } from './ConversationInteractions'
import { SkillEnvironmentOwner } from './SkillEnvironmentOwner'

/** 工作区装配和空闲控制的资源所有权。 */
interface WorkspaceSessionApi {
  /** 打开可执行模型与工作区操作的主会话。 */
  open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle>
  /** 打开无模型的持久状态控制会话。 */
  openControl(options: ConversationControlOptions): Promise<ConversationWorkspaceHandle>
}

// Platform 的公开预算合同只接受有限正整数，以其主任务使用的最大安全整数表示不限用量。
const ModelUsageBudget = Object.freeze({
  modelCalls: Number.MAX_SAFE_INTEGER,
  modelTokens: Number.MAX_SAFE_INTEGER,
})
// 单次 worker 激活最多四小时；父期限、取消和祖先用量限制仍由 Platform 执行。
const WorkerRunTimeoutMs = 4 * 60 * 60 * 1000
const AgentConcurrency = 4

/** 受限宿主通过原有能力声明执行；产品使用标准 Node 环境。 */
function residentModules(
  modules: readonly string[]
): NonNullable<VelarosRuntimeOptions['residentModules']> {
  return [...modules, 'velaros:interaction', 'velaros:widget'].map((module) => ({ module }))
}

export class WorkspaceSession implements WorkspaceSessionApi {
  public constructor(
    private readonly runner: CodeRunnerApi | undefined,
    private readonly shells: ShellHostRegistryApi,
    private readonly nodeExecutable?: string,
    private readonly nodePackagesDirectory?: string,
    private readonly skills?: SkillRegistryApi,
    private readonly computer?: ComputerSpacePort,
    private readonly locateMarkItDown?: () => Nullable<MarkItDownLaunchSpec>,
    private readonly features?: FeatureService
  ) {}

  /**
   * 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。
   * 命令借用应用共用的宿主：这一轮起的后台任务在运行结束后接着跑，关闭时不释放宿主。
   * 标准 Node 程序在会话工作目录运行；事务性项目能力仅在项目空间装配。
   * 选择 browser Skill 时挂浏览器、开发者工具与 CDP：浏览器会话操作的是界面上这个会话的受控页面，
   * 别的会话操作外部浏览器里它自己的标签页。
   */
  public async open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle> {
    options.signal.throwIfAborted()
    const root = options.workspace
    const browser = options.browser
    const space =
      options.space ??
      inferWorkspaceSpaceFromBindings({
        workspaceRoot: root,
        browserSiteUrl: browser?.mode === 'embedded' ? 'bound-page' : undefined,
      })
    const shellRoot = root ?? options.shellRoot
    const memory = options.memory
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    let skills: Nullable<SkillSessionApi> = null
    let skillOwner: Nullable<SkillEnvironmentOwner> = null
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
      const descriptor = spaceRegistry.get(space)
      const defaults = descriptor.defaultSkills
      const projectEnabled = descriptor.environment.modules.includes(VelarProjectModule.specifier)
      const registry = this.features?.runtime(options.features ?? []) ?? this.skills
      const featureInstructions = this.features
        ? await this.features.instructions(options.features ?? [])
        : ''
      skills = registry
        ? await createSkillSession({
            registry,
            selection: skillComposition.select(
              await registry.list(),
              options.skills ?? [],
              defaults
            ),
          })
        : null
      const grants = skills?.catalog.flatMap((skill) => skill.grants) ?? []
      const hostModules: Record<string, OperationModuleDefinition> = {}
      if (skills && registry)
        skillOwner = new SkillEnvironmentOwner(skills, registry, this.shells, options.sessionId)
      let node: VelarosRuntimeOptions['node']
      const modules: Array<NonNullable<VelarosRuntimeOptions['modules']>[number]> = []
      if (shellRoot) {
        modules.push(createAgentConsoleModule(this.shells, options.sessionId, shellRoot))
        const shell = this.shells.host(shellRoot)
        if (this.nodeExecutable) {
          const execution = createNodeExecutionEnvironment({
            cwd: shellRoot,
            directory: resolve(options.dataDir, 'node'),
            host: shell,
            executable: this.nodeExecutable,
            packageDirectory: this.nodePackagesDirectory,
            runtime: skills?.environment,
            authorize: async () => {
              options.signal.throwIfAborted()
            },
            output: (output) => options.showCommandOutput(output),
          })
          node = {
            ...execution,
            execute: (request, output, signal) => execution.execute(request, output, signal),
            acquireRuntime: skills ? (signal) => skills!.acquireRuntime(signal) : undefined,
          }
        }
        if (skills && this.features)
          modules.push(
            createCapabilityModule({
              surface: VelarFeaturesModule,
              implementation: featuresOperations,
              instanceId: options.sessionId,
              context: (call): FeaturesOperationContext => ({
                features: this.features!.host(shellRoot, skills!, options.features ?? []),
                abortSignal: call.signal,
                recordEffect: call.recordEffect,
                authorize: (operation, input, signal) =>
                  confirm(`Feature ${operation}\n${stringifyPretty(input)}`, signal),
              }),
            })
          )
        else if (skills && registry)
          modules.push(
            createCapabilityModule({
              surface: VelarSkillsModule,
              implementation: skillsOperations,
              instanceId: options.sessionId,
              context: (call): SkillsOperationContext => ({
                registry,
                lease: skills!,
                session: skills!,
                cwd: shellRoot,
                sourceScope: 'unrestricted',
                abortSignal: call.signal,
                recordEffect: call.recordEffect,
                authorize: (mutation, signal) =>
                  confirm(
                    `Skill ${mutation.operation}\n${stringifyPretty(mutation.request)}`,
                    signal
                  ),
              }),
            })
          )
        // 本机路径里的 `~` 展开到家目录，相对路径相对当前会话工作目录。
        const resolveSystemPath = (path: string) =>
          resolve(shellRoot, currentPlatform.normalizeUserPathInput(path, homedir()))
        // 办公文档按 Skill 注入有限能力，外部转换资源由插件注册处定位。
        // 项目里路径相对项目根、出不了项目；系统会话里按上面的换算，整台机器都是它的根。
        const office: OfficeSpacePort = {
          getRootPath: () => root ?? parse(shellRoot).root,
          locateMarkItDown: () => toNullable(this.locateMarkItDown?.()),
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
        for (const surface of [VelarOfficeDocumentsModule, VelarMarkitdownModule]) {
          if (!grants.includes(surface.specifier)) continue
          hostModules[surface.specifier] = createCapabilityModule({
            surface,
            implementation: officeOperations,
            instanceId: shellRoot,
            context: (call) => ({
              abortSignal: call.signal,
              office,
              recordEffect: call.recordEffect,
            }),
          })
        }
        // 看图通过按需能力交付真实图像；普通文件操作在 Node 环境执行。
        // 普通文件操作走 Node；项目事务按需用 velaros:project，看图共用项目内核。
        if (!projectEnabled) {
          const images = createLocalImagePort({ resolvePath: resolveSystemPath })
          modules.push(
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
            context: (call) => ({
              abortSignal: call.signal,
              sessions: confirmSessionCreation(sessions, (input, signal) =>
                confirm(
                  `创建同组会话并授予工作区访问权限\n${stringifyPretty({ workspace: input.workspace, root: input.root, site: input.site, task: input.task })}`,
                  signal
                )
              ),
            }),
          })
        )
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
        const browserModules = [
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
          }),
        ]
        for (const module of browserModules) hostModules[module.binding.moduleId] = module
      }
      if (this.computer && grants.includes(VelarComputerModule.specifier))
        hostModules[VelarComputerModule.specifier] = createCapabilityModule({
          surface: VelarComputerModule,
          implementation: computerOperations,
          instanceId: 'desktop',
          context: (call) => ({
            abortSignal: call.signal,
            computer: this.computer!,
            attachImage: (image) => call.attach({ type: 'image-data', ...image }),
          }),
        })
      const feedback = options.feedback
      if (feedback && grants.includes(AgentFeedbackCapability.specifier))
        hostModules[AgentFeedbackCapability.specifier] = createCapabilityModule({
          surface: AgentFeedbackCapability,
          implementation: feedback,
          instanceId: options.sessionId,
          context: (call) => ({ signal: call.signal, confirm, recordEffect: call.recordEffect }),
        })
      const hostEnvironment = options.environment
      const environment = (): Readonly<Record<string, string>> => {
        const entries: Record<string, string> = { ...hostEnvironment?.() }
        if (browser && skills?.skills.some((skill) => skill.grants.includes('velaros:browser')))
          Object.assign(entries, browser.environment())
        const cwd = root ?? shellRoot
        if (cwd) {
          entries.cwd = cwd
          entries.workspace = `${space}; full local access`
          entries.home = homedir()
        }
        return entries
      }
      const resolveProject = await createWorkspaceProjectResolver(toNullable(root), options)
      const modelLimits = options.model.limits
      const completionArtifacts =
        options.completionPolicy === 'model-review' && projectEnabled && root
          ? new WorkspaceCompletionArtifacts(root)
          : undefined
      runtime = await createRuntime({
        runner: this.runner,
        node,
        residentModules: node ? [] : residentModules(descriptor.environment.modules),
        workspace: root,
        // 宿主按项目根直接绑定事务、代码查询与看图；语言扩展由所选 Skill 提供。
        project: projectEnabled
          ? {
              code: descriptor.environment.modules.includes(VelarCodeModule.specifier),
              images: descriptor.environment.modules.includes(VelarImagesModule.specifier),
              resolveProject,
            }
          : false,
        skills:
          skills && registry
            ? { registry, lease: skills, session: skills, hostModules }
            : undefined,
        instructions: [
          descriptor.environment.instructions,
          options.instructions ?? '',
          featureInstructions,
        ].join('\n'),
        executionDepth: options.executionDepth,
        // 每帧带上浏览器当前页面（外部浏览器进了站点才有），模型不用先查就知道页面翻到了哪里。
        environment,
        dataDir: options.dataDir,
        model: options.model,
        protocol: options.toolProtocol ? { transport: options.toolProtocol } : undefined,
        // 主会话按模型输入容量规划，避免通用运行时的默认工作窗口提前封段。
        context: {
          policy: { windowTokens: modelLimits.inputTokens },
          limits: { ...ModelUsageBudget, modelTokensPerHour: Number.MAX_SAFE_INTEGER },
          maintenance: { profile: ModelUsageBudget },
          completion:
            completionArtifacts && root
              ? {
                  kind: 'model-review',
                  artifacts: completionArtifacts,
                  validation:
                    this.nodeExecutable && process.platform === 'darwin'
                      ? createNodeCompletionValidationHost({
                          workspace: root,
                          artifacts: completionArtifacts,
                          executable: this.nodeExecutable,
                          signal: options.signal,
                        })
                      : undefined,
                }
              : undefined,
        },
        modules,
        limits: { turns: Number.MAX_SAFE_INTEGER },
        modelTools: {
          maxChildren: Number.MAX_SAFE_INTEGER,
          maxSessions: Number.MAX_SAFE_INTEGER,
        },
        // 显式覆盖 worker 的独立用量预算；模块仍由当前工作区和本轮 Skill 授权决定。
        agents: {
          onEvent: options.showAgentEvent,
          profiles: {
            worker: {
              description: `在当前工作区内完成子任务；模型为 ${options.model.id}，继承本次主任务的模型连接与推理设置。`,
              instructions: [
                descriptor.environment.instructions,
                options.agentInstructions ?? '',
              ].join('\n'),
              model: options.model,
              node: Boolean(node) || !this.runner,
              modules: [
                ...new Set([
                  ...modules.map((module) => module.binding.moduleId),
                  ...Object.keys(hostModules),
                  ...(skills?.catalog.flatMap((skill) =>
                    skill.manifest.contribution.capabilities
                      .filter((capability) => skill.grants.includes(capability.module))
                      .map((capability) => capability.module)
                  ) ?? []),
                  ...(projectEnabled
                    ? [
                        VelarProjectModule.specifier,
                        VelarCodeModule.specifier,
                        VelarImagesModule.specifier,
                      ]
                    : []),
                ]),
              ],
              budget: ModelUsageBudget,
              limits: { turns: Number.MAX_SAFE_INTEGER, timeoutMs: WorkerRunTimeoutMs },
            },
          },
          concurrency: AgentConcurrency,
          maxChildren: Number.MAX_SAFE_INTEGER,
        },
        widgets: { show: (widget) => options.showWidget(widget) },
        search: false,
        memory: memory ? () => memory : false,
        authorize: async () => {
          options.signal.throwIfAborted()
        },
      })
      options.signal.throwIfAborted()
      session = await runtime.openSession(options.sessionId)
      const owner = runtime
      return {
        session,
        trace: (query) => owner.trace(options.sessionId, query),
        close: async () => {
          await owner.close()
          await skillOwner?.release()
        },
      }
    } catch (error) {
      await runtime?.close()
      await skillOwner?.release()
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
