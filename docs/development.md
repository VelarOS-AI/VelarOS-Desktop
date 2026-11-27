# 开发

能力格式、Codex/Markdown 导入、宿主 SDK 与导入规则见 [Feature 能力系统](features.md)。

## 准备

开发工具链使用 Node 24.22.0 LTS 和 Bun 1.4.3；安装包携带同版本 Node，包管理版本由根清单的 `packageManager` 固定。

Desktop 通过固定 GitHub Release 归档消费 Platform 基础包、能力包和 UI，三者直接使用精确资产 URL。基础与能力包放在主进程运行依赖，UI 放在 devDependencies。正式消费清单、发布库归档清单和锁文件不保留 overrides 或 resolutions；普通 Bun 解析必须使用唯一基础实例，不能满足时回依赖所属仓修复，不增加本地覆盖。临时开发覆盖不得提交到正式清单或锁文件。仓内私有包仍使用 workspace:。锁文件记录完整依赖与 integrity，归档来源、版本、提交和校验值记录在 `resources/runtime-snapshot.json`；`build/runtime-packages` 只用于归档核验，不参与解析。先安装 GitHub CLI（`gh`），再准备快照和安装依赖：

```sh
node scripts/publishing/platformSnapshot.mjs
bun install --frozen-lockfile
```

Platform 与 UI 仓库及固定版本 Release 均已公开；归档可匿名读取，快照脚本使用 `gh` 下载并核对清单中的哈希。当前清单中的 UI 也由快照脚本下载，不是直接从 GitHub Packages 安装；仅在联调其他私有 registry 包时才需要通过环境注入 `NODE_AUTH_TOKEN`。`.npmrc` 只保留变量引用，不能填入真实令牌。

下载失败时先核对清单中的仓库、tag 和资产名，以及当前账号的读取权限；不要删除锁文件或改成不固定的最新版绕过。恢复已有归档后，可用 `node scripts/publishing/platformSnapshot.mjs --verify-only` 离线核对。

联调 `../VelarOS-Platform` 或 `../VelarOS-UI` 时，先由所属仓构建公开发行目录或生成固定归档。基础 `@velaros-ai/velaros` 与扩展 `@velaros-ai/capabilities` 必须精确同版；不能把旧统一包或兄弟仓源码路径当成新能力包。临时链接只对已生成公开 dist 的包目录执行 `bun link`，Desktop 再按实际联调范围链接对应包；临时 file/link 来源不进入正式清单。

Desktop 只经公开包入口导入。依赖有改动先在所属仓验证并重新构建；已链接的公开产物由开发监听链按所属包触发主进程重建。固定归档消费不读取兄弟仓源码。

PPTX 当前采用用户批准的非维护第三方依赖源码补丁窄例外，通过 Bun 修复发行包内的字体持久性与轴布局，仍使用官方 3.3.1 依赖关系。固定来源、文件摘要、上游 PR、重现步骤和退役条件见 [依赖补丁](../patches/README.md)；上游正式修复版本可消费后删除，不在产品层重复实现或维护独立发行源。Platform、UI 等依赖的所属仓根修规则保持。

固定快照的具体版本以清单为准，不在本文重复维护版本表。正式打包使用这份清单及锁文件，在隔离安装中验证接口与启动行为。

## 日常命令

| 命令                                | 说明                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `bun run dev`                       | 快速构建 main/preload，启动 renderer 的 Vite dev server 与 Electron；main 改动只重建，输入 `r` 重启 |
| `bun run scripts:run dev:auto`      | 同上，main/preload 改动后自动重启 Electron                                                          |
| `bun run scripts:run dev:sourcemap` | 带 main/preload sourcemap 启动                                                                      |
| `bun run scripts:run dev:smoke`     | 启动开发版并确认页面能加载                                                                          |
| `bun run typecheck`                 | 顺序检查四个类型分区（node、node-tests、web、web-tests），全量约 5 秒                               |
| `bun run test`                      | 五分钟内逐文件隔离跑全部日常回归，最多四路（--native 单独跑原生验收）                                                |
| `bun run check -- --scope source`   | 批次提交前集中检查源码；另选最小必要的受影响测试，CI 使用同一源码入口                                |
| `bun run scripts:help`              | 列出全部根命令与用途                                                                                |

开发版在 Electron 初始化期间预热渲染入口、应用运行时和聊天页。依赖扫描仍覆盖全部页面；扫描结果完整时立即交付已完成的预构建，避免首屏继续等待模块抓取。渲染进程热更新、调试映射和生产分包保持原有行为。

启动时的依赖内容校验每批并发读取最多 8 个文件，不逐文件同步读取或额外查询时间戳。缓存身份由路径和实际字节决定，相同内容重新构建不清空预构建缓存；同大小、同时间戳的字节变化仍会失效。启动日志分别记录启动器模块加载、主进程构建和依赖校验耗时。

开发版应用数据根是仓库的 `.velaros/data`；账号存储由 `VELAROS_SHARED_DATA_ROOT` 独立决定，默认与同机其他实例共享。隔离测试须同时设置 `VELAROS_DATA_ROOT`、`VELAROS_SHARED_DATA_ROOT` 和 `VELAR_HOOKS_PORT=0`，避免使用真实账号及占用中的 Hook 端口。再次 `bun run dev` 会先结束已有的开发版。
停止或替换开发实例时先向 Electron 主进程发送退出信号，保留 renderer 完成同步保存；主进程退出后回收残余子进程，超过 5 秒才强制结束进程组。

架构检查工具在 `packages/arch-guard-velaros` 内维护，包含 CLI、检查引擎与 Desktop 规则；根目录通过 `workspace:*` 使用它。独立运行 `check:architecture` 或 `bun run test` 会先构建该包；`check` 共用一次构建。

## 测试

测试放在 `tests/`，路径镜像被测代码（`tests/src/...`、`tests/scripts/...`）。单个文件：

```sh
bun test ./tests/src/path/to/example.test.ts
node --test tests/scripts/path/to/example.test.mjs
```

同进程按整目录跑会跨文件串 mock；`bun run test` 保留逐文件独立进程，最多四路执行。读源文件做正则断言的测试不进类型分区，改签名或删分支后要把相关测试逐个跑一遍。

日常按完整相关批次合并验证，只选最小必要的受影响文件，多个文件经 `bun run test -- <路径…>` 一次运行。主 agent 统一安排，子 agent 不各自整仓检查；保留已通过结果，失败只补实际修复或未覆盖项。不默认启动全量回归、压力测试、长时间 E2E、大型矩阵或反复生产构建。公开接口、持久化和进程边界需要实证时，选择最小真实单轮场景；等价的小删改不新增镜像测试。

Feature 的产品合同通过 `@velaros-ai/capabilities/features` 消费，底层 Skill 环境按公开能力入口接入。Desktop 接缝包括：`FeatureImport.test.ts` 的保真与路径边界、`FeatureService.test.ts` 的导入、安装代次、卸载与取消、`SkillEnvironmentOwner.test.ts` 的后台租约、`IpcLifecycle.test.ts` 的来源与参数检查，以及 `runtime.test.mjs` 的真实 Node 与宿主 SDK 交付。界面在隔离数据根下打开 `#/settings?tab=features`；会话手选与人员默认引用共同决定预载上下文，草稿、队列和发送请求只保存能力身份与安装代次。全部已安装能力均可发现和按需加载，主进程从实际安装清单装配完整贡献。

Skill 依赖安装直接使用 Platform 的 `createNpmSkillInstaller`，本地 `file:` 依赖的复制与发布后可读性由该安装器保证。`StandardNodeRuntime.test.ts` 使用应用自带的 Node 与 npm 验证实际安装、锁文件恢复和生命周期脚本授权。

## 门禁

日常批次使用 `bun run check -- --scope source`，配合上述必要相关测试。无 scope 的 `check` 仍是全量入口，只在确有完整检查需求时使用；以下是运行器的实际边界，不要求每批启动全量回归。

`bun run check` 通过 `runQualityChecks.mjs` 在 240 秒共享预算内运行全部源码门、一次日常回归、lint、格式和四个类型分区。架构包只构建一次；独立源码门最多两路、测试最多四个隔离进程，lint 与类型检查顺序执行。测试不再从源码门中重复启动。单独 `bun run test` 的预算为 280 秒；超时终止进程树、报告未完成项并失败。CI 将同一入口按 `--scope source` 与 `--scope tests` 分到两个并行 Ubuntu job；每个 job 限制五分钟，恢复校验过的快照并冻结安装后，各执行一次对应检查，避免双核机器同时争抢类型程序与测试资源。逐项耗时与诊断保存在 `.velaros/workspace/checks/{quality,tests}.json`。原生 Electron、ASAR、浏览器验收显式运行 `bun run test -- --native`。各门的判据见 `scripts/checks/README.md`，回归范围见 `tests/README.md`。

- 棘轮基线只准缩小：修掉存量后用对应的 `:update` 命令收紧，别用它把新违规抬进基线。
- arch-guard 的 code-style 规则按默认级别执行；检查和修复须保留值、短路求值与字段存在语义，不为统一拼写强制改写。按模块成批完成后统一验证。规则确实不适用的地方写 `// @arch-guard:suspend <规则> 理由：…`；它管其后三十来行内的同一规则，所以紧贴着放。
- 格式化用 Prettier：提交前跑 `bun run format`，`check:format` 在 `check` 里守着（`.prettierignore` 排除测试夹具、docs 与 Markdown）。`git config blame.ignoreRevsFile .git-blame-ignore-revs` 让 blame 跳过整仓格式化那次提交。

## 验证改动

- **类型与门禁**：集中运行 `bun run check -- --scope source`；仅复核一侧时使用既有类型分组与相关静态门，遵守原资源限制。已通过结果保留，不因小改动重复全套。
- **Lint 资源**：`bun run lint` 按类型分区逐个启动独立进程，每个进程最多 2GB、45 秒，结束即释放类型程序；应用源码和测试各以最多 100 个文件为一组，独立架构规则包以最多 150 个文件为一组，只加载该组及原分区的全局声明、导入图，逐文件顺序检查，JS 与声明文件最后统一检查，规则不缩减。分区超过资源上限时继续拆分。`lint:fix` 使用同一调度。
- **构建**：`node_modules/.bin/electron-vite build` 后 `node scripts/build/verifyElectronOutput.mjs`。
- **真实运行**：`bun run scripts:run dev:smoke`，或以 `--remote-debugging-port` 启动已构建的应用，经 CDP 在渲染进程里执行检查脚本、截图；不要接管用户屏幕。
- **构建产物能不能起来**：开发服务器不分块，只在打包产物里出的毛病（分块的执行顺序、懒加载）`dev:smoke` 看不到。构建后跑 `VELAROS_DATA_ROOT=<临时目录>/data VELAROS_SHARED_DATA_ROOT=<临时目录>/shared VELAR_HOOKS_PORT=0 node_modules/.bin/electron . --velaros-mac-launch-smoke-test`：界面渲染出内容才打印 `VELAROS_MAC_LAUNCH_SMOKE_OK` 并以 0 退出，界面空白以 1 退出。三个变量都要给：数据根隔离本机数据与单实例锁，共享根隔离各产品共用的登录态（不给就是拿真实账号启动），端口 0 避开正在运行的应用占着的 Hook 端口。开发版开着的时候到单独的 worktree 里构建，别和它抢 `build/electron`。
- **驱动运行中的应用**：`node scripts/tools/velar-hooks.mjs <命令>` 发任务、看状态、批准、截图，详见 [headless-driving.md](./headless-driving.md)。测试会话是真会话，测完删掉。

## 提交

常驻提示词的字符数检查是评审预算，不是运行时截断上限。预算字段旁说明适用场景与容量理由；必要合同、示例和错误恢复说明优先保留，确有需要时同步提高预算并验证任务行为，不为通过检查删减系统能力。Desktop 的标准 Node 集成场景预算为 5,100 字符，覆盖 Platform 的任务收尾与并行调用指导，以及项目优先使用事务、保留工具链例外和减少重复读取的说明；计数前归一化工作目录。此处仅为提示内容评审预算，不改变模型真实上下文窗口或运行时限制。

提交前逐项核对暂存集（`git status`、`git diff --cached --stat`），只暂存本次改动；不要用 stash。提交信息首行是 `type(scope): 简述`，正文说清为什么。推送由用户决定。

## 模型与辅助功能配置

已有配置文件无法解析或结构无效时，保留原件并明确报错，不自动重置；已选供应商不可用时保留该选择，由用户明确重选。

模型设置的密钥和服务地址在编辑期间只更新当前供应商草稿，失去焦点后提交对应字段；保存失败保留输入，旧回执不覆盖后续编辑。设置页只在点击校验按钮时验证连接，不在输入或失焦时自动校验，也不显示保存中提示。

AI 模型设置提供同级的 OpenAI-compatible Gateway（Chat Completions）和 Codex CLI（Responses）。聊天在同一网关收到首个 HTTP 403 且尚无响应数据时可尝试另一项一次。两项已配置时须使用相同地址与密钥才能切换。另一项成功完成响应后，Desktop 保存成功协议，并同步当前仍指向该网关的聊天默认设置。

Codex CLI 预设的推理、凭据校验和模型目录请求使用固定的 Codex CLI 交互模式 User-Agent。参考值来自 Windows 上 Codex CLI 0.171.0-alpha.13.2 的实际请求，Desktop 无需安装 CLI。

自动翻译和下一步建议默认关闭，可在「AI 模型 → 辅助模型功能」分别开启或关闭，开关通过各任务的 `enabled` 保存并同步到已打开的会话。开启后使用当前会话选择的聊天模型及其供应商凭据。需要单独覆盖时，在数据根的 `config/settings.json` 中设置 `system.auxiliaryModels.thinkingTranslation` 或 `system.auxiliaryModels.chatSuggestions` 的 `provider` 与 `model`；两个值均填写时采用该覆盖。空值沿用当前聊天。工具调用协议可在同文件的 `system.advancedRuntime.toolProtocol` 配置为 `auto`、`tools` 或 `text`。

新会话建议最多四条，下一步建议最多三条；提示与展示使用相同上限，材料不足时可以返回空列表。结构化输出由 schema 校验，展示只负责修剪空白、排序和去重。

个人页通过反馈对话框提交问题。人员执行中使用的 `velaros:feedback` 由 Desktop 宿主提供，收集应用环境与最近主日志、本机脱敏后按当前会话确认策略上传，成功回执带反馈 id。

反馈 ZIP 在解压前核对全部条目的路径和限额：压缩包最多 60 MB、100 个条目，单文件展开最多 5 MB，总展开最多 25 MB。仅解压支持的文本并校验实际大小和 CRC；二进制直接排除，上传包由脱敏文本重新生成。生成包最多包含 99 个证据文件与一份报告，报告计入展开预算；父目录只体现在文件路径中，两侧使用相同的条目与展开预算。

宿主指令要求带内嵌 JavaScript、正则的大段 HTML 优先走 当前执行协议的 `blobs` 原文绑定，用 `velaros:program` 的 `blobs` 读取。JSON 传输编码完成后，原文直接写文件或传给 `widget.show`，避免再套模板或手工反转义。展示前检查最终内容的脚本语法、浏览器 `input pattern` 的 `v` 标志与正反例；交互验收在浏览器中另行完成。指令改善生成流程，不能替代每份产物的实际验证。


## 能力与插件构建

`bun run scripts:run build:computer-use` 构建当前原生平台的 Computer Use 自包含运行时；Desktop 打包入口自动执行它。构建使用固定版本与 SHA-256 的 CPython，并把第三方依赖装入构建目录。用户运行时使用应用资源中的解释器。

`bun run scripts:run build:plugins` 构建 MarkItDown 完整插件，产物在 `artifacts/plugins/`，包含内部 Skill、独立 Python 运行时和插件清单。`manifest-<platform>-<arch>.json` 给出版本、大小与 SHA-256。发布系统应按插件自身版本发布完整归档；客户端仅接受本地目录声明的同版本包，安装失败保持当前安装状态。产物构建不切换 Cloud 发布状态。

## 发版执行策略

Desktop 发版默认直接运行构建、打包、签名、公证和上传，不自动重跑源码测试、快照回归、全量 check 或安装包启动/更新冒烟测试。测试入口保留，打包报错后针对错误处理，不循环执行已完成验证。依赖恢复、冻结安装、源提交身份、签名、公证及发布资产完整性检查仍是产物生成和发布协议的一部分，不伪造成功回执。临时公开源码仓库发版时，成功或失败收尾均恢复私有。

## Windows 安装与数据

Computer Use 运行环境在依赖安装完成后移除 Python 字节码缓存、开发头文件、导入库、IDLE、示例和构建时使用的 pip，减少 Setup 解压与复制的小文件数。保留标准库源码、包元数据、许可证和 PyAutoGUI 需要的 Tcl/Tk；发布前仍由随包 Python 验证运行依赖。

交互安装在程序目录之后选择专用数据目录，默认保留已登记的位置。静默安装可用 `/DATA_DIR="D:\VelarOS Data"`（`/D=` 程序路径仍须放最后）。新位置不迁移旧数据；更换已有位置时应先关闭应用并自行备份。安装器与应用共用 `InstalledDataLocation` 的位置格式和目录归属规则。

卸载默认只删除软件；勾选删除数据时清理本用户登记的数据。静默卸载只有显式传入 `/DELETE_DATA` 才清理；更新卸载始终保留数据。共享账号存储和其他 VelarOS 产品不属于 Desktop 的清理范围。
