import { homedir } from 'node:os'
import { parse, resolve } from 'node:path'

import type { FeatureSelection } from '@velaros/ipc'

import {
  type BrowserOperationContext,
  browserOperations,
  cdpOperations,
  createBrowserLoginGate,
  devtoolsOperations,
} from '@velaros-ai/capabilities/browser'
import {
  VelarBrowserModule,
  VelarCdpModule,
  VelarDevtoolsModule,
} from '@velaros-ai/capabilities/browser/contracts'
import { computerOperations, type ComputerSpacePort } from '@velaros-ai/capabilities/computer'
import { VelarComputerModule } from '@velaros-ai/capabilities/computer/contracts'
import {
  type FeaturesOperationContext,
  featuresOperations,
  VelarFeaturesModule,
} from '@velaros-ai/capabilities/features'
import { imageOperations } from '@velaros-ai/capabilities/images'
import { VelarImagesModule } from '@velaros-ai/capabilities/images/contracts'
import { createLocalImagePort } from '@velaros-ai/capabilities/images/local'
import type { MarkItDownLaunchSpec } from '@velaros-ai/capabilities/office'
import { officeOperations, type OfficeSpacePort } from '@velaros-ai/capabilities/office'
import {
  VelarMarkitdownModule,
  VelarOfficeDocumentsModule,
} from '@velaros-ai/capabilities/office/contracts'
import {
  createProjectCapabilityModule,
  createProjectCodeModule,
  createProjectCodeQuery,
  createProjectContextSource,
  createProjectImagesModule,
  createProjectKernel,
  createProjectObservationProvider,
  createSkillProjectCodeQuery,
  type ProjectCodeIndexApi,
  type ProjectSpacePort,
} from '@velaros-ai/capabilities/project'
import { VelarCodeModule, VelarProjectModule } from '@velaros-ai/capabilities/project/contracts'
import { sessionsOperations } from '@velaros-ai/capabilities/sessions'
import { VelarSessionsModule } from '@velaros-ai/capabilities/sessions/contracts'
import {
  createSkillSession,
  skillCapabilityModules,
  skillComposition,
  type SkillSessionApi,
} from '@velaros-ai/capabilities/skills'
import { webOperations } from '@velaros-ai/capabilities/web'
import { VelarWebModule } from '@velaros-ai/capabilities/web/contracts'
import type {
  RuntimeNodeOptions,
  SessionControlLease,
  SnapshotObservationProvider,
  VelarosRuntime,
  VelarosRuntimeOptions,
  VelarosSession,
} from '@velaros-ai/velaros'
import { createCapabilityModule, createRuntime, openSessionControl } from '@velaros-ai/velaros'
import { createEnvironmentRegistry } from '@velaros-ai/velaros/act/system'
import type { ContextSourcePort, ContextStorage } from '@velaros-ai/velaros/context'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import {
  isBoolean,
  isEmpty,
  isNonBlankString,
  isPlainObject,
  isTrue,
  stringifyPretty,
  toNullable,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import type {
  ApprovalDecision,
  OperationContext,
  OperationModuleDefinition,
  ToolConfirmationDecisionOptions,
} from '@velaros-ai/velaros/kernel'
import { createNodeExecutionEnvironment } from '@velaros-ai/velaros/node'

import { spaceRegistry } from '../../../shared/capabilities/DesktopCapabilityScopeDescriptors'
import { userFacingError } from '../../../shared/UserFacingError'
import { AgentFeedbackCapability } from '../../domain/rules/AgentFeedbackCapability'
import type {
  ConversationControlHandle,
  ConversationControlOptions,
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'
import { createWorkspaceProjectResolver } from '../../infrastructure/storage/WorkspaceProjectResolver'
import { rejectedReasons } from '../../utils/async'
import { sha256Hex } from '../../utils/storage'
import { createAgentConsoleModule } from '../services/AgentConsoleService'
import type { FeatureService } from '../services/FeatureService'
import { createPersonMemoryModule } from '../services/PersonMemoryModule'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'

import { LoginConfirmation } from './ConversationInteractions'
import { preparePersonContext } from './PersonContext'
import { SkillEnvironmentOwner } from './SkillEnvironmentOwner'

/** 工作区装配依赖；无扩展的宿主不需要产品能力服务。 */
export interface WorkspaceSessionOptions {
  /** 应用共用的本机 shell 宿主；会话结束后后台任务继续由它持有。 */
  shells: ShellHostRegistryApi
  /** 产品随包提供的标准 Node 可执行文件；Node 测试宿主可使用自身入口。 */
  nodeExecutable: string
  /** 发行版独立 Node 的默认 npm 环境根目录。 */
  nodePackagesDirectory?: string
  computer?: ComputerSpacePort
  locateMarkItDown?: () => Nullable<MarkItDownLaunchSpec>
  features?: FeatureService
}

// Platform 的公开预算合同只接受有限正整数，以其主任务使用的最大安全整数表示不限用量。
// 单次 worker 激活最多四小时；父期限、取消和祖先用量限制仍由 Platform 执行。
const WorkerRunTimeoutMs = 4 * 60 * 60 * 1000
const AgentConcurrency = 4

/** 当前未装配代码图谱后端；语言查询只通过已授权的真实语言 Skill 提供。 */
const UnavailableCodeGraph: ProjectCodeIndexApi = {
  isAvailable: () => false,
  query: async () => {
    throw new AppError('UNAVAILABLE', 'Desktop has no code graph backend configured.')
  },
}

/** 工作区装配和空闲控制的资源所有权。 */
export class WorkspaceSession {
  public constructor(private readonly dependencies: WorkspaceSessionOptions) {}

  /**
   * 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。
   * 命令借用应用共用的宿主：这一轮起的后台任务在运行结束后接着跑，关闭时不释放宿主。
   * 标准 Node 程序在会话工作目录运行；事务性项目能力仅在项目空间装配。
   * 选择 browser Skill 时挂浏览器、开发者工具与 CDP，统一操作人员工作会话的受控页面。
   */
  public async open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle> {
    options.assertCurrent()
    options.signal.throwIfAborted()
    const root = options.workspace
    const browser = options.browser
    const space = options.space
    const shellRoot = options.shellRoot
    if (!shellRoot)
      throw userFacingError(
        'UNAVAILABLE',
        'An execution session requires an authorized working directory.',
        {
          key: 'errors.conversation.executionRootRequired',
        }
      )
    const memory = options.memory
    const person = options.person
    if (memory && !person)
      throw userFacingError('VALIDATION', 'Person memory requires a verified person.', {
        key: 'errors.people.sessionPersonRequired',
      })
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    let storage: ContextStorage | undefined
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
      const tools = person?.configuration.tools ?? descriptor.environment.modules
      const defaults = descriptor.defaultSkills
      const features = this.dependencies.features
      const selections = new Map((options.features ?? []).map((feature) => [feature.id, feature]))
      const references = person?.configuration.capabilities ?? []
      if (features && references.length) {
        const catalog = await features.catalog()
        options.assertCurrent()
        options.signal.throwIfAborted()
        for (const id of references) {
          const feature = catalog.find(
            (entry) => entry.id === id && entry.installed && entry.enabled
          )
          if (!feature?.generation)
            throw userFacingError('UNAVAILABLE', 'A default person capability is unavailable.', {
              key: 'errors.conversation.featuresUnavailable',
            })
          if (!selections.has(id))
            selections.set(id, { id, generation: feature.generation, grants: feature.grants })
        }
      }
      const selected: FeatureSelection[] = [...selections.values()]
      if (!features && (!isEmpty(selected) || !isEmpty(references) || !isEmpty(defaults)))
        throw userFacingError('UNAVAILABLE', 'Feature service is required by this workspace.', {
          key: 'errors.conversation.featuresUnavailable',
        })
      const configuredModules = new Set([...descriptor.environment.modules, ...tools])
      const projectEnabled = Boolean(root) && configuredModules.has(VelarProjectModule.specifier)
      const registry = features?.runtime()
      const [featureInstructions, personInstructions] = await Promise.all([
        features ? features.instructions(selected) : '',
        preparePersonContext({
          person,
          memory,
          query: options.taskQuery ?? '',
          signal: options.signal,
        }),
      ])
      options.assertCurrent()
      options.signal.throwIfAborted()
      const availableSkills = registry ? await registry.list() : []
      options.assertCurrent()
      options.signal.throwIfAborted()
      skills = registry
        ? await createSkillSession({
            registry,
            selection: skillComposition.select(
              availableSkills,
              selected.map(({ id, ...selection }) => ({ name: id, ...selection })),
              defaults
            ),
          })
        : null
      if (skills && registry)
        skillOwner = new SkillEnvironmentOwner(
          skills,
          registry,
          this.dependencies.shells,
          options.sessionId
        )
      options.assertCurrent()
      options.signal.throwIfAborted()
      const grants = [...tools, ...(skills?.catalog.flatMap((skill) => skill.grants) ?? [])]
      const hostModules: Record<string, OperationModuleDefinition> = {}
      const personMemoryModule = person
        ? createPersonMemoryModule(options.sessionId, (sessionId) =>
            sessionId === options.sessionId ? memory : undefined
          )
        : undefined
      const modules: Array<NonNullable<VelarosRuntimeOptions['modules']>[number]> = []
      if (options.team) modules.push(options.team.module)
      if (personMemoryModule) modules.push(personMemoryModule)
      modules.push(createAgentConsoleModule(this.dependencies.shells, options.sessionId, shellRoot))
      const shell = this.dependencies.shells.host(shellRoot)

      const execution = createNodeExecutionEnvironment({
        cwd: shellRoot,
        directory: resolve(options.dataDir, 'node'),
        host: shell,
        executable: this.dependencies.nodeExecutable,
        packageDirectory: this.dependencies.nodePackagesDirectory,
        runtime: skills?.environment,
        authorize: async () => {
          options.assertCurrent()
          options.signal.throwIfAborted()
        },
        output: (output) => options.showCommandOutput(output),
      })
      const node: RuntimeNodeOptions = {
        ...execution,
        // 工厂返回类实例，展开不包含原型方法；调用时保留执行器自己的接收者。
        execute: (request, output, signal) => execution.execute(request, output, signal),
        acquireRuntime: skills ? (signal) => skills!.acquireRuntime(signal) : undefined,
      }

      if (skills && features)
        modules.push(
          createCapabilityModule({
            surface: VelarFeaturesModule,
            implementation: featuresOperations,
            instanceId: options.sessionId,
            context: (call): FeaturesOperationContext => ({
              features: features.host(shellRoot, skills!, selected),
              abortSignal: call.signal,
              recordEffect: call.recordEffect,
              authorize: (operation, input, signal) =>
                confirm(`Feature ${operation}\n${stringifyPretty(input)}`, signal),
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
        locateMarkItDown: () => toNullable(this.dependencies.locateMarkItDown?.()),
        inspectEnvironment: async (commands) => ({
          commands: (await shell.inspectEnvironment(commands)).commands,
        }),
        runCommand: (command, commandOptions, signal) =>
          shell.runCommand(
            [command.file, ...command.args].join(' '),
            {
              cwd: commandOptions.cwd,
              timeoutMs: commandOptions.timeoutMs,
              maxOutputChars: commandOptions.maxOutputChars,
              nativeCommand: command,
              // Office 收到结果就会回收临时文件，必须等本次进程真实退出并排空输出。
              waitForClose: true,
            },
            undefined,
            signal
          ),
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
              sessions,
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
      if (this.dependencies.computer && grants.includes(VelarComputerModule.specifier))
        hostModules[VelarComputerModule.specifier] = createCapabilityModule({
          surface: VelarComputerModule,
          implementation: computerOperations,
          instanceId: 'desktop',
          context: (call) => ({
            abortSignal: call.signal,
            computer: this.dependencies.computer!,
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
        if (
          browser &&
          (tools.includes(VelarBrowserModule.specifier) ||
            skills?.skills.some((skill) => skill.grants.includes(VelarBrowserModule.specifier)))
        )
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
      options.assertCurrent()
      options.signal.throwIfAborted()
      const projectSources: ContextSourcePort[] = []
      const projectSnapshots: SnapshotObservationProvider[] = []
      if (projectEnabled && root) {
        const kernel = await createProjectKernel({
          root,
          transactionStatePath: resolve(
            options.dataDir,
            'projects',
            sha256Hex(root),
            'transactions.json'
          ),
        })
        options.assertCurrent()
        options.signal.throwIfAborted()
        const queryCode =
          skills && registry
            ? createSkillProjectCodeQuery(UnavailableCodeGraph, {
                registry,
                lease: skills,
                session: skills,
              })
            : createProjectCodeQuery(UnavailableCodeGraph, [])
        const project: ProjectSpacePort = {
          getRootPath: () => root,
          kernel: async () => kernel,
          queryCode,
        }
        const projectOptions = { instanceId: root, project, resolveProject }
        modules.push(createProjectCapabilityModule(projectOptions))
        if (configuredModules.has(VelarCodeModule.specifier))
          modules.push(createProjectCodeModule(projectOptions))
        if (configuredModules.has(VelarImagesModule.specifier))
          modules.push(
            createProjectImagesModule({
              ...projectOptions,
              resizeImage: createLocalImagePort({ resolvePath: (path) => path }).resizeImage,
            })
          )
        projectSources.push(createProjectContextSource({ id: 'project', kernel }))
        projectSnapshots.push(createProjectObservationProvider())
      }
      const skillModules =
        skills && registry
          ? await skillCapabilityModules.create({
              registry,
              lease: skills,
              session: skills,
              node,
              hostModules,
            })
          : []
      options.assertCurrent()
      options.signal.throwIfAborted()
      const directModules = Object.values(hostModules).filter((module) =>
        tools.includes(module.binding.moduleId)
      )
      // 人员直接授权与 Skill 授权共用模块身份；直接授权不因另一份 Skill 的撤权而失效。
      const mountedModules = [
        ...new Map(
          [...skillModules, ...modules, ...directModules].map((module) => [
            module.binding.moduleId,
            module,
          ])
        ).values(),
      ]
      // SDK 绑定保持同一人员的固定模块身份；每次执行的开关只限制发现与派发。
      const moduleAccess = (sessionId: string, moduleId: string): boolean =>
        (moduleId !== personMemoryModule?.binding.moduleId || Boolean(memory)) &&
        (moduleId !== options.team?.module.binding.moduleId || sessionId === options.sessionId)
      const ownedSkills = skillOwner
      storage = localContextStorage({ path: resolve(options.dataDir, 'context.sqlite') })
      const packageEnvironment = node.npm
        ? createEnvironmentRegistry({
            directory: resolve(options.dataDir, 'environments', 'default'),
            npm: node.npm,
            reservedPackages: node.runtime?.packages.map((entry) => entry.name),
          })
        : undefined
      const modelLimits = options.model.limits
      runtime = await createRuntime({
        binding: options.binding,
        storage,
        resources: ownedSkills ? [{ close: () => ownedSkills.release() }] : [],
        node,
        packageEnvironment,
        instructions: [
          ...personInstructions,
          descriptor.environment.instructions,
          options.team?.instructions ?? '',
          options.instructions ?? '',
          featureInstructions,
        ].join('\n'),
        executionDepth: options.executionDepth,
        // 每帧带上会话当前页面，模型不用先查就知道页面翻到了哪里。
        environment,
        model: options.model,
        protocol: options.toolProtocol ? { transport: options.toolProtocol } : undefined,
        // 主会话按模型输入容量规划，避免通用运行时的默认工作窗口提前封段。
        context: {
          policy: { windowTokens: modelLimits.inputTokens },
          sources: projectSources,
          snapshots: projectSnapshots,
        },
        modules: mountedModules,
        moduleAccess,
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
                options.team?.workerInstructions ?? '',
                featureInstructions,
                options.agentInstructions ?? '',
              ].join('\n'),
              model: options.model,
              node: true,
              modules: mountedModules
                .map((module) => module.binding.moduleId)
                .filter(
                  (moduleId) =>
                    moduleId !== options.team?.module.binding.moduleId &&
                    moduleAccess(options.sessionId, moduleId)
                ),
              budget: false,
              limits: { turns: Number.MAX_SAFE_INTEGER, timeoutMs: WorkerRunTimeoutMs },
            },
          },
          concurrency: AgentConcurrency,
          maxChildren: Number.MAX_SAFE_INTEGER,
        },
        widgets: { show: (widget) => options.showWidget(widget) },
        authorize: async () => {
          options.assertCurrent()
          options.signal.throwIfAborted()
        },
      })
      options.assertCurrent()
      options.signal.throwIfAborted()
      session = await runtime.openSession(options.sessionId)
      options.assertCurrent()
      options.signal.throwIfAborted()
      const owner = runtime
      return {
        session,
        trace: (query) => owner.trace(options.sessionId, query),
        traceBranches: () => owner.traceBranches(options.sessionId),
        close: () => owner.close(),
      }
    } catch (error) {
      // 只在创建成功后由 Runtime 持有存储与资源；初始化失败不能泄漏连接或提前释放仍在执行的租约。
      const cleanup = await Promise.allSettled(
        runtime ? [runtime.close()] : [storage?.close(), skillOwner?.release()]
      )
      const failures = rejectedReasons(cleanup)
      if (failures.length)
        throw new AggregateError(
          [error, ...failures],
          'Conversation initialization and cleanup failed.'
        )
      throw error
    }
  }

  /** 空闲笔记控制只打开绑定工作区的存储；不配置模型或业务操作。 */
  public async openControl(
    options: ConversationControlOptions
  ): Promise<ConversationControlHandle> {
    options.assertCurrent()
    const storage = localContextStorage({ path: resolve(options.dataDir, 'context.sqlite') })
    let lease: SessionControlLease | undefined
    try {
      lease = await openSessionControl({
        sessionId: options.sessionId,
        binding: options.binding,
        storage,
      })
      options.assertCurrent()
      const owner = lease
      return {
        session: owner,
        trace: (query) => owner.trace(query),
        traceBranches: () => owner.traceBranches(),
        close: () => owner.close(),
      }
    } catch (error) {
      try {
        await (lease ? lease.close() : storage.close())
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Conversation control initialization and cleanup failed.'
        )
      }
      throw error
    }
  }
}
