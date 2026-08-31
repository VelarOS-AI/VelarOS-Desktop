# 打包与分发

用 electron-builder 打包桌面版。配置见根目录 [`electron-builder.yml`](../electron-builder.yml)。

## 打包命令

```bash
# macOS（Apple 芯片，产出 dmg + zip）
bun run scripts:run package:mac

# Windows（x64，产出 NSIS Setup.exe 安装向导）
bun run scripts:run package:win

# Linux（x64，产出 AppImage）
bun run scripts:run package:linux
```

安装包和未打包应用在 `artifacts/desktop/`（已 gitignore）。

仓库内生成内容统一收在三类目录：

| 根目录       | 子目录                                                                              | 内容                                 |
| ------------ | ----------------------------------------------------------------------------------- | ------------------------------------ |
| `.velaros/`  | `data/`、`workspace/`                                                               | 开发数据、类型检查与构建缓存         |
| `build/`     | `electron/`、`sidecar-host/`                                                        | 可重建的应用编译中间产物             |
| `artifacts/` | `desktop/`、`plugins/`、`skills/`、`release-metadata/`、`candidates/`、`agent-lab/` | 安装包、市场归档、发布清单与评测归档 |

- `package:*` 会先跑 `release:1.0` 专用门禁（组件 API、工具 schema、全仓类型、workspace preflight、当前差异架构和 diff 空白检查），再执行 production build 与打包；完整仓库清理仍使用 `bun run check`。
- 正式包必须在目标系统原生构建：macOS arm64、Windows x64、Linux x64。命令会先校验宿主，禁止从 macOS 交叉生成 Windows/Linux 包，避免把宿主机原生模块和资源误装进目标包。
- Windows 产物不是免安装 executable；安装向导允许选择“仅为我 / 所有用户”和安装目录，并创建开始菜单与桌面快捷方式。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `build/electron/` 直接装配一个未压缩目录产物）。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

## 正式版 Mod 发布清单

官方可选 Mod 是否随 Desktop 正式版交付，由版本库内的
[`resources/mods/release-mods.json`](../resources/mods/release-mods.json) 唯一决定。System、Project、
Memory、Web Search、Office、Computer Use、Agent Engines 与 Web Agent Bridge 是
隐藏的必要内置 Mod，不受这份可选清单裁剪。Browser 是隐藏、
受信的内置实验 Mod：普通用户看不到它，但发行构建可通过该清单决定是否随包交付；当前清单启用。

- 清单只控制官方可选 Mod；必需件不可裁剪。Computer Use Mod 交付工具/权限组合，
  但平台 runtime 仍是设置「插件」页独立下载的 `computeruse` 资源插件，两者不重复打包。
- 每个可配置 Mod 都必须显式写 `true` 或 `false`。新增身份但漏配、写入未知身份或非 boolean 值时，
  `check:release-mods` 与 `release:1.0` 会直接失败。
- `false` 表示打包应用不注册、不展示且不可启用该官方 Mod；同 id 的磁盘 pack 也不能绕过发布清单。
  已有工作区和落盘设置不删除，界面只保留停用展示与归档。
- 清单必须随源码提交，禁止用临时环境变量覆盖。这样同一 source commit、版本和平台不会构建出
  Mod 集合不同却身份相同的候选产物。

## 关于签名（重要）

macOS 已接入 Developer ID 签名与 Apple notarization；Windows 暂无代码签名证书。

## 正式包安全与性能门禁

- main、preload、renderer 的 production bundle 全部压缩，renderer 永远不生成 source map；发布前和 ASAR 打包后都会再次扫描 `.map`、TypeScript 源文件和 `sourceMappingURL`。
- 正式包强制关闭并隐藏“调试能力”设置，所有业务 `BrowserWindow` 禁用 DevTools，同时移除远程调试和 Node inspect 命令行入口。
- Electron Fuses 关闭 `RunAsNode`、`NODE_OPTIONS` 和 Node CLI inspect，开启 ASAR 完整性校验并只允许从 `app.asar` 加载应用代码。
- `app.asar.unpacked` 只允许原生二进制和数据；JS loader 留在受完整性保护的 ASAR 内。签名后还会校验 Developer ID、hardened runtime、公证票据与 Fuse 状态。
- 资源插件与 Desktop 主程序分离，不进入安装包（**CloakBrowser 除外，见下方「CloakBrowser 内置」**）。按需安装产物进入当前系统用户的 VelarOS 组织级共享资源根；Desktop、Workbench 等产品解析同一份，不在各自 `userData` 重复安装。Chromium locale 只保留中英文，压缩等级使用 `normal`，避免 `maximum` 带来的高耗时低收益。

这些措施会显著提高篡改和直接阅读成本，但客户端代码无法做到绝对不可逆；真正的密钥和发布权限不能放进 Desktop。

### macOS

- 使用 `Developer ID Application: zhenglian zhang (BQLV66VD9C)` 签名，开启 hardened runtime，并通过 `resources/packaging/entitlements.mac*.plist` 给 Electron/V8 及 helper 配置必需权限。
- `mac.forceCodeSigning: true` 会在证书缺失或失效时直接终止构建，防止静默发布未签名产物。
- `mac.notarize: true` 已开启。公证凭据只从环境变量或 macOS 钥匙串读取，不提交到仓库。
- Touch ID / Passkey 的 WebAuthn 平台认证器使用 `BQLV66VD9C.com.velaros.desktop.webauthn` 钥匙串组。Developer ID 直分发包必须嵌入 Apple Developer 后台为显式 App ID `com.velaros.desktop` 生成的 Developer ID provisioning profile，否则 macOS `taskgated` 会在主进程执行前拒绝启动。

发布机本地保存 profile 和对应元数据，二者都已被 Git 忽略：

```bash
# Apple Developer 下载的二进制 profile
resources/packaging/VelarOS_Developer_ID.provisionprofile

# 本地发布环境变量；至少记录 Team ID、Bundle ID、WebAuthn group、profile 路径和 notary profile
.env.release.local
```

生成或更新 profile 后先解码确认它授权了正确的 application identifier 和 keychain group：

```bash
security cms -D -i resources/packaging/VelarOS_Developer_ID.provisionprofile | plutil -p -
```

发布门禁会在构建前验证本地 profile 的 App ID、钥匙串授权和 `ExpirationDate`，剩余有效期不足 30 天也会拒绝打包；签名后会再次验证 App 内的 `Contents/embedded.provisionprofile`，最后真实启动 Electron 主进程。不得通过移除 WebAuthn entitlement 绕过门禁。

本机推荐把公证凭据保存为 `notarytool` 钥匙串 profile（密码提示中输入 Apple 账户的 App 专用密码，不是 Apple 账户登录密码）：

```bash
xcrun notarytool store-credentials "velaros-notary" \
  --apple-id "你的 Apple 账户邮箱" \
  --team-id BQLV66VD9C

APPLE_KEYCHAIN_PROFILE=velaros-notary bun run scripts:run release:mac
```

完整候选发布使用同一个本机钥匙串 profile：

```bash
bun run release --channel canary
```

Desktop 只允许 `stable` 与 `canary` 两种安装通道。发布脚本会把通道编译进主进程：官网稳定版安装包只跟随 stable，预览版安装包只跟随 canary；客户端配置不能改写。直接运行单平台打包命令时默认生成 stable，预览版必须从带 `--channel canary` 的一键发布入口构建。

修复已发布的同版本 Desktop 坏包时必须额外显式传入 `--replace-existing`；普通发布不要使用：

```bash
bun run release --channel canary --replace-existing
```

`release` 会自动使用 `APPLE_KEYCHAIN_PROFILE`，未设置时默认检查 `velaros-notary`。它先在本机构建、公证并 staged 上传 macOS 资产，再分别触发 Desktop 与 Plugins 两条 GitHub 工作流；Apple 证书和公证凭据不进入 GitHub。如果本机 `gh auth token` 无权写目标私有 Release 仓库，可仅在当前终端设置 `VELAROS_RELEASE_REPO_TOKEN`。

一键入口会先完成候选资产布局与远端配置预检，再开始耗时的 macOS 签名/公证。公证仍必须发生在最终 DMG/ZIP 生成之前，确保安装包内是已经装订票据的应用。

#### 重试与公证产物复用（强制）

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。字段全部一致时，无论产物还在本机、已经 staged，还是只完成了部分上传，都必须视为同一份文件并直接复用。
- 开始 `package:mac` 或 `bun run release` 前先检查 `artifacts/desktop/`，把其他版本的 DMG、ZIP、blockmap 和 `latest-mac*.yml` 移出候选收集目录。不要等签名、公证完成后才处理混版文件。
- 上传、DNS、目录整理、catalog/manifest、远端 Windows/Linux 工作流或 GitHub 计费失败，不会让已签名、公证的 macOS 文件失效。重试时只补传缺失资产、补写清单或重跑失败的远端工作流，不得再次提交 Apple 公证。
- 重试前依次核对本地 staged manifest、远端 staged manifest 与 Release 资产。只要身份字段一致，就保留当前 DMG/ZIP、blockmap、更新元数据和 staged manifest。
- 仅当源码提交或版本变化、文件缺失/损坏、SHA-256 不一致，或签名/公证验证明确失败时，才重新构建并公证。

如果失败发生在 macOS staged 完成之后，重跑相同 source commit 的发布入口会直接复用远端 staged 资产。若失败发生在 staged 上传完成之前，先从上传/清单阶段恢复并完成 staged，不能直接重跑一键入口触发新的 macOS 构建。

签名并公证成功的正式包可直接打开，不应要求用户执行 `xattr` 绕过 Gatekeeper。

### Windows

未签名，SmartScreen 会弹「Windows 已保护你的电脑」→「更多信息」→「仍要运行」。不需要证书也能装。

## Windows 正式签名（后续）

- **Windows**：买代码签名证书（OV/EV），配 `win.certificateFile` / `certificatePassword`（或用云签名）。

## 图标

图标从**单一 SVG 真源自动生成**，不手放静态文件：

- 源：`src/renderer/public/velaros-icon.svg`（与 `brandIcon.ts` 的 `VelarSailIconSvg` 同一帆标，也是运行时窗口/favicon 图标）。
- `bun run scripts:run build:icon`（脚本 `scripts/build/generateAppIcon.mjs`）用 `@napi-rs/canvas` 把它渲染成 `resources/packaging/icon.png`（1024²，已 gitignore）。
- electron-builder 以 `resources/packaging/icon.png` 为源，**自动生成 mac 的 `.icns` 与 win 的 `.ico`**。
- `package:mac/win/linux` 已在打包前自动调用 `build:icon`，无需手动。

改图标只改那个 SVG 即可，打包会自动带上。

## 打进包的原生模块（排错参考）

主进程被 vite bundle 进 `build/electron/main`，运行时仍需从 `node_modules` external require 这些**原生模块**：`better-sqlite3`、`@napi-rs/canvas`、`@lancedb/lancedb`。`asarUnpack` 只解包实际需要 `dlopen` 的 `.node` 文件，JS loader 继续留在 ASAR 内。

> `@lancedb/lancedb` 和 `gpt-tokenizer` 是被 bundle 的 workspace 包的**传递依赖**，electron-builder 的依赖图扫不到，所以已在根 `package.json` 显式提为直接依赖——否则打包会漏掉、运行时 `Cannot find module`。以后再引入这类「只被 workspace 包用到的 external 原生/运行时依赖」，记得同样提为直接依赖。

## 随包内置技能（`resources/skills/` 进 ASAR）

`resources/skills/**` 由 `electron-builder.yml` 的 `files:` 收进 **app.asar**，相对路径与仓库里完全一致。
运行时按 `app.getAppPath() + 'resources/skills'` 解析（`src/main/agent/skills/BundledSkillProvider.ts`）
——开发下 `getAppPath()` 是仓库根、打包后是 `…/Resources/app.asar`，**两种形态共用同一个表达式，没有分支**。

为什么进 ASAR 而不是 `extraResources`（与 CloakBrowser 相反的选择）：

- 这些 markdown 会进模型的系统提示，属于**提示词注入面**；放进受 `enableEmbeddedAsarIntegrityValidation`
  完整性校验的归档里，比放在用户可随手改写的 `Contents/Resources/` 目录更合适；
- 它不需要真实文件路径。CloakBrowser 必须落 ASAR 外是因为 resolver 要 `import()` 真实路径，
  而技能只被 `node:fs` 读取——主进程的 fs 对 ASAR 内路径是透明的。

代价是随包技能**打包后不可编辑**（这正是想要的：内置技能可停用不可改）。用户想要自己的版本有两条路：
在 `storage/skills/` 放同 id 的文件（最高优先级），或从技能市场装一份同 id 的新版（次高）。
三来源优先级 = **用户文件 > mod/市场 > 随包内置**，判决全文在 `BundledSkillProvider` 的类注释。

> 门：`scripts/checks/toolDescriptionBudget.mjs` 第⑤步机械核对 `files:` 里那一行还在。
> 删掉它，开发版照常绿而打包版所有 `skill:<id>` 指针全部 404——这类「两种形态行为不同」的断链
> 只能由门抓，别指望测出来。

## CloakBrowser 内置（唯一进包的运行时）

CloakBrowser **随应用包分发**，不再是「装了才有」的资源插件（用户拍板：直接内置使用）。

**为什么内置**：后台浏览器代理是浏览器工作区的核心能力，而按需下载那条路对它一直是死的——
`CloakBrowserRuntimeResolver` 从不扫用户安装目录（Desktop 只往自己的 `appResourceRuntime` 注册
安装根，而这个 resolver 读的是 Platform 侧另一个从未被接线的 `browserResourceRuntime` 单例），
所以就算用户点了安装，运行时也起不来。内置之后 `process.resourcesPath` 这条候选根直接命中。

**产物落点**：`electron-builder.yml` 的 `extraResources` 把 `build/electron/resources/cloakbrowser` 拷进
`VelarOS.app/Contents/Resources/cloakbrowser/`，正好对上 resolver 的 `<root>/cloakbrowser/cloakbrowser-<platform>-<arch>` 候选。

- **必须在 asar 外**：resolver 用真实文件路径 `existsSync` + `import()`，asar 内的虚拟路径找不到；
  `app.asar.unpacked` 也不行——发布门禁禁止任何 JS 出现在 unpacked 目录。因此不需要 `asarUnpack`。
- **`files:` 里的 `!build/electron/resources/**` 保留**：那条管的是 asar，与 extraResources 不冲突。
- **代价**：安装包 +361MiB（其中 352MiB 是 `Chromium.app`）。

**构建期怎么拿到产物**：

```bash
# 常规：现装（需要 bun + npm registry + Chromium 下载源）
node scripts/build/packageCloakBrowserResources.mjs

# 用本机已有副本（离线可用；源必须是**符号链接完好**的运行时，别拿旧发行归档，见下方签名坑②）
VELAROS_CLOAKBROWSER_RESOURCE_SOURCE=/absolute/path/to/cloakbrowser-darwin-arm64 \
  node scripts/build/packageCloakBrowserResources.mjs
```

> **剪枝是内置的前提**。`releaseSecurity.mjs` 的 afterPack 会扫 `Contents/Resources` 全树，命中
> `.map` / `.d.ts` / 尾部 `sourceMappingURL` 就整包失败，而 cloakbrowser + playwright-core 的 npm
> 产物带着 285 个 map/声明文件与 96 处 map 注释（侧载时代从不进包，所以这事没暴露过）。
> 构建脚本末尾的 `sanitizeRuntimeTree` 会剪掉它们（判据直接复用门禁自己的正则，不另抄一份），
> 因此**门禁一条都没有放宽**。剪枝**跳过 `Chromium.app`**：改签名 bundle 里任何一个字节都会让
> 签名失效；实测它内部本来也没有可剪的文件。

### 签名（两条都踩过，都已修）

`Chromium.app` 出厂是 ad-hoc 签名，进包后必须重签成 Developer ID——公证不接受 Developer ID
应用里嵌一份 ad-hoc 签名的可执行代码。

**① 逐文件签 → 以小时计**。默认交给 electron-builder 的签名走查，会把这棵树里几千个 `.pak`
之类的**数据文件逐个** `codesign`，每个还带 `--timestamp`（一次 Apple 时间戳服务往返）；实测跑了
20 分钟还没轮到外层 app。给数据文件单独盖签名本身也是错的——它们本该由所属 bundle 的
`CodeResources` 封印覆盖。
**修**：`mac.signIgnore` 把 `/Contents/Resources/cloakbrowser/` 排除出 electron-builder 的走查，
改由 `releaseSecurity.mjs` 的 afterPack **按 bundle 整体签一次**（实测 ~3 秒）。afterPack 跑在签名
之前，外层 app 随后按哈希封印整个 `Resources`，嵌套签名保持有效。

**② 符号链接被解析成绝对路径 → 签名直接失败**。表现是两个看起来无关的报错：

```
unsealed contents present in the root directory of an embedded framework   # 签嵌套 Chromium 时
VelarOS.app: invalid destination for symbolic link in bundle               # 签外层 app 时
```

根因是同一个：`fs.cp` 的 **`verbatimSymlinks` 默认值会把符号链接解析成绝对路径**再写下去，于是
`Versions/Current -> 145.0.7632.109` 这类相对链接变成指向**构建机** `build/electron/resources/…` 的绝对路径。
`Versions/Current` 一断，framework 结构就散了（于是 ①「未封印内容」），装到用户机上更是一包死链。
**修在产出侧**：`packageCloakBrowserResources.mjs` 与 `packageDistributionBundle.mjs` 的 `cp`
一律显式 `verbatimSymlinks: true`，不是在签名侧加 workaround。

> 注意 v0.1.9 那份发行归档里的 cloakbrowser **已经带着绝对链接**（就是这个默认值造成的），
> 不能拿它当 `VELAROS_CLOAKBROWSER_RESOURCE_SOURCE` 的源。本次内置改为直接现装
> （`node scripts/build/packageCloakBrowserResources.mjs`，无 env）。

entitlements 用 **inherit 档**（`resources/packaging/entitlements.mac.inherit.plist`：`allow-jit` /
`allow-unsigned-executable-memory` / `disable-library-validation` 三位已齐）——**不能**用主档，
那里的 `keychain-access-groups` 要 provisioning profile 授权，嵌套 bundle 没有。

本机没配签名身份（或 `package:dir`）时 afterPack 跳过签名这一步，不报错。

**遗留（未做，记账）**：`resourcePluginCatalog.mjs` 仍保留 cloakbrowser 条目——**打包需要它来构建
产物**，但发布链（`plugins:archive` / publishing 三件套）也会因此继续把这份 361MiB 产物当可下载
插件上传。要停掉需给 catalog 加「内置件不发布」标记并改三个 publishing 脚本，涉及无法在本机验证的
发布流水线，故单独成批。

## 外置插件与网页桥 Mod 打包

远端插件闭集只有 `codegraph`、`markitdown`、`computeruse` 与 `whisper`。它们是成熟的外置开源项目，与 Desktop 主程序分离，通过 `plugins:build [ids...]` 构建、`plugins:archive [ids...]` 归档，再由 Cloud 插件目录下载。Whisper 的源码、编译产物和模型复用 `build/electron/.whisper-build/` 缓存，但缓存和 runtime 都不进入 Desktop 安装包。

### 前端库「双份重复」瘦身

`main` 与 `renderer` 都由 vite 打包（`build/electron/main` + `build/electron/renderer`），纯前端库（mermaid/@phosphor-icons/cytoscape/date-fns/shiki/react-dom/katex/d3…）已 tree-shake 进 `build/electron/renderer`；但因它们在 `dependencies` 里，electron-builder 又把**整包原始版**塞进 asar 的 `node_modules`，运行时永不加载 = 死重量。已在 `electron-builder.yml` 的 `files` 里用 `!node_modules/<pkg>/**` 排除（约 −109M）。

判据：这些包不在 `build/electron/main` 的运行时 `require()/import()` 传递闭包内。**新增排除前务必核对闭包**，且**切勿排除动态加载的依赖**——如 `@lancedb/lancedb-<platform>`（运行时拼平台包名 require）、`pyright`（子进程 spawn），静态扫描看不到它们但必须保留。

**运行时怎么工作**（已有机制，无需改代码）：

- 插件面板只列上述四个外置插件；未安装的显示为 `missing`，可点安装。
- `AppResourcePluginService.listCatalog()` 固定枚举这四个插件，缺失时状态 `missing` 或 `fallback`、`installSource: not-installed`。
- 安装走 `AppResourcePluginInstaller`：使用当前 VelarOS 登录令牌从 Cloud 拉 `manifest.json` → 由 Cloud 鉴权并代理流式下载 tar.gz（带进度）→ sha256 校验 → 解压到用户数据目录 → resolver 即时点亮，**无需重启**。Desktop 不直接访问 GitHub 或其他插件产物上游。
- 资源缺失且未安装时，`*Resolver.resolve()` 返回 `null`，对应能力**优雅关闭、不崩**。

**本地插件产物验证：**

```bash
bun run scripts:run plugins:build             # 或在后面追加指定插件 id
bun run scripts:run plugins:archive           # 生成当前平台 tar.gz + manifest.json
```

网页 Agent 桥不是插件，而是随 Desktop 交付的内置 Mod。打包命令把校验过的 VelarOS-Extension Release zip 封装到 `build/electron/mods/velaros.web-agent-bridge`，再由 `extraResources` 落到应用资源目录：

```bash
VELAROS_WEB_AGENT_BRIDGE_ARTIFACT=/absolute/path/to/VelarOS-Extension-X.Y.Z.zip \
  node scripts/build/packageWebAgentBridgeMod.mjs
```

未显式指定制品时，正式打包会下载并校验脚本中锁定版本与 SHA-256 的官方 Extension Release；这是构建期取材，运行中的 Desktop 不从服务器下载网页桥。只有本地联调需要源码热更新时才设置 `VELAROS_WEB_AGENT_BRIDGE_SOURCE=/absolute/path/to/VelarOS-Extension`。

插件使用完全独立的发布通道。正式发布按每个 `plugin id + version` 查询公开 GitHub Release：单个插件版本已有完成 manifest 时只跳过该插件；其余变化插件继续构建；全部插件都一致时整条 Plugins 工作流不触发。缺失版本先在本机生成并 staged 上传 `darwin-arm64`，再由独立的 Windows/Linux plugin job 构建另外两个平台。Cloud 保存 tag + asset ID 并匿名读取公开资产；Desktop 固定通过 `/v1/plugins/*` 获取当前目录，不保存或推断上游地址。

**端到端验证**：四个远端插件验证清单、下载、校验与即时激活；网页桥验证打包资源存在、无需登录或设置开关即可配对。

> 本地执行 `plugins:archive` 仍只生成当前机器的平台。一键发布会先把有变化的 darwin-arm64 插件 staged 上传；`Release Plugins` 工作流只处理这些插件 ID 的 win32-x64、linux-x64 产物，并从三个 staged 清单汇总部署。
