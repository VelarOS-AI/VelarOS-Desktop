# 打包与发布

安装包由 electron-builder 在目标系统原生构建；macOS 可从 Windows 手动触发 GitHub Actions，也可在受控 Mac 本机发布。候选签名、上传并汇总到 VelarOS-AI/VelarOS-Releases，Cloud 再切换 current。

## 打包

用 electron-builder 打包桌面版。配置见根目录 [`electron-builder.yml`](../electron-builder.yml)。

### 打包命令

在对应的原生主机运行一条命令。正式入口使用 `VELAROS_DESKTOP_UPDATES=core`，一次编译后顺序生成两套首装介质和一个共享核心包。

```bash
VELAROS_DESKTOP_UPDATES=core bun run scripts:run package:mac:both
VELAROS_DESKTOP_UPDATES=core bun run scripts:run package:win:both
VELAROS_DESKTOP_UPDATES=core bun run scripts:run package:linux:both
```

PowerShell 用 `$env:VELAROS_DESKTOP_UPDATES = "core"` 设置环境变量。安装及发布文件在 `artifacts/desktop/`，Mac 两份与最终字节绑定的证明在 `artifacts/release-metadata/`。日常只验证单规格时仍可使用 `package:mac`、`package:win` 或 `package:linux`。

仓库内生成内容统一收在三类目录：

| 根目录       | 子目录                                         | 内容                         |
| ------------ | ---------------------------------------------- | ---------------------------- |
| `.velaros/`  | `data/`、`workspace/`                          | 开发数据、类型检查与构建缓存 |
| `build/`     | `electron/`                                    | 可重建的应用编译中间产物     |
| `artifacts/` | `desktop/`、`release-metadata/`、`candidates/` | 安装包与发布清单             |

- 原生 `package:<平台>:both` 先校验宿主，编译生产代码，核对 bundle 大小与发布安全配置并生成正式图标。随后打包 Lite、Pro 与共享核心。
- 正式包必须在目标系统原生构建：macOS arm64、Windows x64、Linux x64。命令会先校验宿主，禁止从 macOS 交叉生成 Windows/Linux 包，避免把宿主机原生模块和资源误装进目标包。
- Windows 使用 NSIS 向导为当前用户安装。选择可写的安装目录后，Setup 创建 `data/` 子目录、开始菜单和桌面快捷方式。
- 只想快速验证打包装配、跳过重新构建：`bun run scripts:run package:dir`（用现有 `build/electron/` 直接装配一个未压缩目录产物）。

### 原生 Feature 与核心更新验收

普通 PR 在 Ubuntu 日常测试中运行 Feature 导入、目录隔离、作者 Skill、Lite/Pro 首装规格和 Node 种子复用回归。macOS arm64 和 Windows x64 在同一 CI 中运行对应的定向用例。三端都用系统归档工具解开便携开发指南的 ZIP，从含空格和中文的路径运行它声明的示例，并检查 Lite 导出的作者包可在 Pro 重新安装。

每次新构建在上传前读取本平台的两个完整更新与共享 core。macOS、Windows 使用各自的 ZIP，Linux 使用 AppImage 的 `--appimage-extract`。在对应主机的仓库根目录可复跑：

```bash
VELAROS_TEST_DESKTOP_MEDIA=artifacts/desktop bun test ./tests/scripts/publishing/nativeDesktopMedia.test.ts
```

PowerShell 先执行 `$env:VELAROS_TEST_DESKTOP_MEDIA = 'artifacts/desktop'`。验收读取正式文件名及配对 YAML，分别在含空格和中文的用户数据路径初始化 Lite 和 Pro，从介质的 `features/skills/velaros-feature-development` 安装行数统计示例。切换到同一 core 后，测试重新打开数据根的 `features/` 注册表，核对数据根 `desktop-profile.json` 中的首装规格，用原有 Node 执行已安装示例并运行 npm。Pro 从介质的 `features/plugins` 读取清单，从 `features/plugin-archives` 离线安装五个官方 Feature，实际运行 Python、MarkItDown、电脑控制驱动，并检查 Office 预览资源和浏览器 Skill。

`dry_run=true` 时，Windows 和 Linux 还从最终的 Pro 安装目录启动 Electron，等到首窗渲染成功才通过。Windows 运行 `node scripts/build/verifyNativeLaunch.mjs`，Linux 无显示器的 runner 运行 `xvfb-run -a node scripts/build/verifyNativeLaunch.mjs`。远程 stage 完整时，正常发布直接复用回执，`finalize_only` 只处理已上传资产。

> 首次打包会自动下载对应平台的 Electron 二进制并重编译原生模块（better-sqlite3 等），稍慢。

### Windows 应用内更新

从 0.2.3 起，应用内更新下载 ZIP，校验后在独立目录解压；应用退出后，由程序目录外的 Node 进程替换 EXE、ASAR 和运行资源。替换失败恢复旧程序，安装目录中的 `data/`、卸载程序和用户额外放入的文件保留。发布 ZIP 为 `data/` 保留顶层位置。

`afterPack` 生成 `windows-update-manifest.json` 与独立更新进程。程序目录内存储数据从清单版本 2 开始支持。首次从清单版本 1 升级时使用新版 Setup 更换卸载程序，之后可继续使用应用内更新。打包结束后将 ZIP 的大小和 SHA-512 写入 `latest.yml`，发布目录同时记录其 SHA-256 和签名证明。Windows 原生验证应覆盖立即重启更新、退出时自动更新、回滚和数据保留。

0.2.1 等使用旧校验逻辑的版本需要先手动安装一次修复版，之后使用应用内文件替换更新。

### 关于签名（重要）

macOS 已接入 Developer ID 签名与 Apple notarization；Windows 暂无代码签名证书。

### 正式包安全与性能门禁

- main、preload、renderer 的 production bundle 全部压缩，renderer 永远不生成 source map；发布前和 ASAR 打包后都会再次扫描 `.map`、TypeScript 源文件和 `sourceMappingURL`。
- 应用内 Debug 默认关闭，用户可在正式包中明确开启并持久保存，用于查看运行诊断；所有业务 `BrowserWindow` 在正式包中禁用原生 DevTools，同时移除远程调试和 Node inspect 命令行入口。
- Electron Fuses 关闭 `RunAsNode`、`NODE_OPTIONS` 和 Node CLI inspect，开启 ASAR 完整性校验并只允许从 `app.asar` 加载应用代码。
- `app.asar.unpacked` 只允许原生二进制和数据；JS loader 留在受完整性保护的 ASAR 内。签名后还会校验 Developer ID、hardened runtime、公证票据与 Fuse 状态。
- Chromium locale 只保留中英文，压缩等级使用 `normal`，避免 `maximum` 带来的高耗时低收益。

这些措施用于产物完整性、调试入口收敛和包体控制，不以隐藏源码为安全边界；真正的密钥和发布权限不能放进 Desktop。

#### macOS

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

APPLE_KEYCHAIN_PROFILE=velaros-notary bun run scripts:run package:mac
```

完整候选发布使用同一个本机钥匙串 profile：

```bash
APPLE_KEYCHAIN_PROFILE=velaros-notary bun run release --channel stable
```

Desktop 只允许 `stable` 与 `canary` 两种安装通道。发布脚本会把通道编译进主进程：官网稳定版安装包只跟随 stable，预览版安装包只跟随 canary；客户端配置不能改写。直接运行单平台打包命令时默认生成 stable，预览版必须从带 `--channel canary` 的一键发布入口构建。

修复已发布的同版本 Desktop 坏包时必须额外显式传入 `--replace-existing`；普通发布不要使用：

```bash
bun run release --channel canary --replace-existing
```

`release` 会自动使用 `APPLE_KEYCHAIN_PROFILE`，未设置时默认检查 `velaros-notary`。它只在当前 Apple Silicon Mac 本机构建、公证、staged 上传 `darwin-arm64`，再用 Keychain 内的 catalog attestation 私钥在本地汇总候选；不会触发 GitHub Actions。静态 Release API 上传只使用当前 `gh auth token`。

一键入口会先完成候选资产布局与远端配置预检，再开始耗时的 macOS 签名/公证。公证仍必须发生在最终 DMG/ZIP 生成之前，确保安装包内是已经装订票据的应用。

##### 重试与公证产物复用（强制）

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。字段全部一致时，无论产物还在本机、已经 staged，还是只完成了部分上传，都必须视为同一份文件并直接复用。
- `bun run release` 从 `artifacts/desktop/` 精确选取当前版本的两套完整产物、两份配对 YAML 和唯一 core。以前版本的留存文件可留在目录中。
- 中断在 Mac staged 回执上传前时，保留 `artifacts/desktop/`、两份 `mac-*-release-attestations-core.json` 及 `artifacts/release-metadata/local-mac-staged-manifests/`。从同一提交重跑本机入口，会重新核对本机回执和哈希并续传。新的 runner 可先将先前运行备份的这些文件还原到对应位置。
- 重试前依次核对本地 staged manifest、远端 staged manifest 与 Release 资产。只要身份字段一致，就保留当前 DMG/ZIP、blockmap、更新元数据和 staged manifest。
- 若仅有部分远端二进制且原产物无法恢复，同名文件字节不同会中止续传，使用新版本重新构建。

如果失败发生在 macOS staged 完成之后，重跑相同 source commit 的发布入口会直接复用远端 staged 资产。Windows 与 Linux 必须由各自受控发布机从同一 source commit 独立 staged，并在本地刷新 catalog，不能从 Mac 交叉构建。

签名并公证成功的正式包可直接打开，不应要求用户执行 `xattr` 绕过 Gatekeeper。

#### Windows

未签名，SmartScreen 会弹「Windows 已保护你的电脑」→「更多信息」→「仍要运行」。不需要证书也能装。

### Windows 正式签名（后续）

- **Windows**：买代码签名证书（OV/EV），配 `win.certificateFile` / `certificatePassword`（或用云签名）。

### 图标

修改 `src/renderer/public/velaros-icon.svg` 后运行 `bun run scripts:run build:icon`，将 SVG 和同目录下的两份窗口图标一起提交。页面直接使用 SVG 作为 favicon。应用内的 `DesktopSailMark` 使用同一文件的 `#startup`、`#sidebar` 和 `#running` 视图，分别用于启动页、折叠侧栏和聊天运行提示。

- 正式版窗口使用 `velaros-icon.png`，开发版使用带 DEV 标记的 `velaros-icon-dev.png`，两者均为 512 × 512。
- 打包命令会自动调用 `build:icon` 生成 `resources/packaging/icon.png`（1024 × 1024，已由 Git 忽略）。electron-builder 据此生成 macOS 的 `.icns` 和 Windows 的 `.ico`。

### 打进包的原生模块（排错参考）

主进程由 Vite 构建到 `build/electron/main`；原生模块和需要原生 ESM 加载的 Platform 包通过运行时依赖闭包交付。Platform 外部包名单见 `scripts/build/mainExternalEsmPlatformPackages.json`，不能只按 SQLite 和 Canvas 两个包判断完整闭包。

`asarUnpack` 按 `electron-builder.yml` 解包 `.node`、标准 Node 二进制及终端 helper/DLL 等必须从磁盘执行或加载的文件。SQLite 每个平台只保留当前目标的预编译文件；默认 npm 环境与原生能力的独立资源目录另由构建脚本验证。

#### 依赖与包体

只在渲染进程使用或已经打进 bundle 的依赖放在 `devDependencies`；`dependencies` 只放主进程运行时从 `node_modules` 加载的依赖。electron-builder 按运行时依赖闭包装包，原生 ESM 包与子进程二进制须保留。具体排除项以 `electron-builder.yml` 为准，不按旧的包名列表直接删文件。

应用资源与随包 Node/npm 环境需要保留所分发第三方组件的许可证和必要归属信息；源码采用 Apache-2.0 不改变各依赖的许可证。

## 发布候选

### 当前发布策略

Desktop 的原生包只允许在对应平台的受控发布机上构建、签名、验证和上传：

- Apple Silicon Mac 只产生并上传 darwin-arm64。
- Windows x64 发布机只产生并上传 win32-x64。
- Linux x64 发布机只产生并上传 linux-x64。
- 每个平台提交一份同时覆盖 Lite 与 Pro 的 staged 回执。finalizer 从同一源提交与通道的回执生成一份带签名的目录，逐项核对 GitHub 上的大小和 SHA-256。

macOS 另提供手动工作流 [Release macOS Desktop](../.github/workflows/release-mac.yml)，在 GitHub 的 `macos-26` Apple Silicon runner 上调用同一个发布入口。push 和 PR 不自动触发发布；本机入口也不会代为触发 Actions。

公开候选托管在 VelarOS-AI/VelarOS-Releases。Cloud 的 production current 切换是候选上传后的独立串行步骤。

### 从 Windows 触发 macOS 发布

先把待发布版本的代码、锁文件和中英文更新说明提交并推送。打开 [Actions → Release macOS Desktop](https://github.com/VelarOS-AI/VelarOS-Desktop/actions/workflows/release-mac.yml)，点击 **Run workflow**，选择分支和 `stable` / `canary`，默认执行完整打包发布。也可以在 Windows PowerShell 中运行：

```powershell
gh workflow run release-mac.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable
gh run list --repo VelarOS-AI/VelarOS-Desktop --workflow release-mac.yml --limit 5
# 把输出中的运行 ID 填到下面，等待结果
gh run watch <运行ID> --repo VelarOS-AI/VelarOS-Desktop --exit-status
```

- `check_only=true`：检查固定提交、依赖快照、签名证书、provisioning profile、公证凭据及 catalog 配置，不构建或上传。
- `dry_run=true`：完整构建、签名、公证和验证，保留 Actions 安装包 artifact，不上传 Release。两个开关同时选择时以 `check_only` 为准。
- 两个开关都关闭：上传 DMG、ZIP、blockmap、更新元数据和 immutable staged 回执，汇总签名 catalog。不会修改 Cloud current。
- 只发布触发事件固定的 source commit；运行过程中分支前进不改变构建来源。各次 Mac 发布串行，运行中的发布不会被新触发取消。
- 重跑同一运行会复用同 commit 已上传的 staged 资产；签名产物及发布元数据另保留为 Actions artifact 14 天。若上传 staged 前失败，先下载保留的产物检查，再决定是否重新构建；不要反复公证相同字节。
- Actions 读取 `package.json` 中固定的 Bun 和 Node 版本。依赖先恢复 Platform 校验快照，再 `bun install --frozen-lockfile`；`package:mac` 的发布门禁与本机一致。

工作流使用 `release-candidates` environment，配置如下。凭据仅在所需步骤注入，签名钥匙串使用 runner 临时目录，结束或失败时清理。

| 位置 | 名称 | 用途 |
| --- | --- | --- |
| Repository secret | `ONCE_BUILD_TOKEN` | 读取尚需权限的依赖 Release；公开依赖后重新收敛权限 |
| Environment secrets | `CSC_LINK`、`CSC_KEY_PASSWORD` | Developer ID Application P12 的 base64 和导出密码 |
| Environment secret | `MAC_PROVISIONING_PROFILE_BASE64` | Apple Developer ID provisioning profile 的 base64 |
| Environment secrets | `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` | 公证，Team 必须为 `BQLV66VD9C` |
| Environment secret | `VELAROS_RELEASE_REPO_TOKEN` | 写入公开候选仓库 |
| Environment secret | `VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY` | 现有 Ed25519 catalog 签名私钥 |
| Environment variables | `VELAROS_RELEASE_REPOSITORY` | `VelarOS-AI/VelarOS-Releases` |
| Environment variables | `VELAROS_RELEASE_ATTESTATION_KEY_ID`、`VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS` | 与本机发布一致的签名身份及受信公钥 |

证书/profile 到期时更新 environment secrets，再运行 `check_only=true`。profile 仍须满足 App ID、WebAuthn group 和至少 30 天有效期；缺少配置时直接报出对应变量名，不降级为未签名包。

### Actions 正式打包

[Release Desktop](../.github/workflows/release-desktop.yml) 默认并行构建 macOS arm64、Windows x64 和 Linux x64，也可选择 `platforms=windows` 仅发布 Windows x64。Mac 复用上述签名、公证工作流；Windows/Linux 在目标系统打包。所选平台全部成功上传 staged 资产后，独立 finalizer 强制要求这些平台齐全，统一签署 catalog 和完成回执。依赖、来源与资产完整性检查保留；发版验证范围遵循 [开发约定](development.md#发版执行策略)。

```powershell
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable -f platforms=windows
gh run list --repo VelarOS-AI/VelarOS-Desktop --workflow release-desktop.yml --limit 5
```

`dry_run=true` 只构建和验证，产物保留在 Actions artifacts。正常发布使用源码清单中的版本，不自动加版本、不覆盖不同字节。Windows 沿用当前未配置 Authenticode 证书的发布策略；Mac 仍强制 Developer ID 签名及公证。

发布工作流不修改仓库可见性。源码公开前完成 [开源检查](./open-source.md)，公开之后也不因构建额度或发布失败自动恢复私有；维护者明确要求临时公开时，由发布操作者在发布验证后手动恢复并核对可见性。发布 environment 应限制可发布的分支和审批人；来自 fork 的贡献检查不能取得发布 secrets。

安装包以公开发行仓库中的不可变资产为准；Actions artifact 只是额外备份，存储额度耗尽不会阻断已验证产物的发布。若历史运行在备份或汇总阶段失败，先核对所选平台的构建与 staged 上传全部通过，再用原始 40 位提交恢复汇总；不要重建或覆盖同版本安装包：

```bash
gh workflow run release-desktop.yml --repo VelarOS-AI/VelarOS-Desktop --ref main -f channel=stable -f finalize_only=true -f source_commit=<original-40-character-commit>
```

仅恢复 Windows 时额外传入 `-f platforms=windows`。恢复流程仍要求所选平台齐全，并逐项校验源提交、文件大小及 SHA-256；缺少任一所选平台或来源不一致都会失败。单平台发布后，其他平台继续使用 Cloud 中原有的正式版本。

### 共同前置条件

1. 所有平台必须从同一个已提交、已 push 的 source commit 构建。发布入口会拒绝 dirty tree
   或与 upstream 不一致的提交；Actions 则校验 detached HEAD 等于手动触发事件的 SHA。
2. 发布机已安装 Bun、Node 和 gh，并且 gh auth token 对
   VelarOS-AI/VelarOS-Releases 有 Release 写权限。
3. 当前 Desktop 版本在 package.json 中唯一确定；脚本不会自动改版本或覆盖已有不同字节。
4. `resources/release-notes/desktop.json` 必须为当前版本提供一份中英文说明。发布器为 `desktop` 与 `desktop-lite` 各生成一条带产品标识的签名 notes。
5. catalog 签名使用同一个 Ed25519 身份。私钥只保存在各受控发布机的凭据存储或 Actions environment secrets 中，
   不提交、不打印，也不通过命令行参数传递。
6. 目标仓库必须保持 Public；发布器在任何写操作前都会再次验证。
7. Platform 使用 `resources/runtime-snapshot.json` 固定的本机快照，先运行 `node scripts/publishing/platformSnapshot.mjs` 恢复归档，再冻结安装。发布门验证归档 SHA-256、SHA-512、包名、版本与锁文件；UI 使用固定发布版本。装好后确认应用包里带着 ScriptAct 隔离执行器的资源（`scripts/build/mainExternalEsmPlatformPackages.json`
   登记的包以原生 ESM 形式随包分发）。标准业务执行还需要当前平台的固定 Node 二进制依赖，解包到 `app.asar.unpacked`；发布门校验存在与执行权限，Electron 的 `RunAsNode` 保持关闭。

同版本若已出现不同 SHA-256，默认立即失败。只有修复线上坏包且经过明确授权时才允许
--replace-existing。

### macOS 本地发布

发布 Mac 需要：

- Developer ID Application 证书和与 Team ID 匹配的 provisioning profile；
- notarytool Keychain profile，默认名称 velaros-notary；
- Keychain account mac-local-release 下的三个 generic-password 条目：
  - com.velaros.release.attestation.key-id
  - com.velaros.release.attestation.private-key
  - com.velaros.release.attestation.public-key

入口优先使用显式注入的 catalog 签名环境变量，否则从 Keychain 读取，并把值注入 publisher 子进程。它不会调用 Actions API 读取 variable 或 secret。Release API token 优先使用 `VELAROS_RELEASE_REPO_TOKEN`，否则来自 gh auth token。
若发布机需要指定非默认 Keychain 搜索路径，可仅在本次命令设置
VELAROS_RELEASE_KEYCHAIN_PATH；脚本不会固化用户目录。

预检：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --check-only

正式构建、签名、公证、staged 上传和本地 catalog 汇总：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable

构建验证但不上传：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --dry-run

macOS 正式入口依次执行：

1. 原生宿主校验、生产编译、bundle budget、release security 和正式图标生成。
2. electron-builder Developer ID 签名、hardened runtime 和应用公证。
3. DMG Developer ID 签名、公证、stapler、hdiutil、codesign 与 Gatekeeper 校验；
4. 解包 updater ZIP，并再次验证内含应用的签名、公证票据和 Gatekeeper；
5. 核对每个完整包的 DMG/ZIP blockmap 和元数据，并验证一次共用的核心 ZIP；
6. 生成 `mac-lite-release-attestations-core.json` 和 `mac-pro-release-attestations-core.json`，两份都覆盖同一 core 的最终 SHA-256；
7. 上传 11 份 darwin-arm64 分发文件与该平台双规格 staged 回执；
8. 从全部同 source commit staged 回执重建候选，使用本地 Ed25519 私钥签署 catalog，
   最后上传 candidate 完成回执。

最终本地汇总写入 artifacts/release-metadata/candidate-catalog.json。

### Windows 本地发布

Windows 发布机必须 checkout 与 macOS staged 回执相同的 source commit，并保持 clean/upstream
一致。签名或验证 attestation 必须由 Windows 上的真实校验步骤生成；不得手写状态。

在 PowerShell 中，先由本地凭据存储装载 catalog attestation 环境，再运行维护命令：

    $releaseCommit = git rev-parse HEAD
    $env:VELAROS_RELEASE_REPOSITORY = "VelarOS-AI/VelarOS-Releases"
    $env:VELAROS_RELEASE_REPO_TOKEN = gh auth token
    bun install --frozen-lockfile
    $env:VELAROS_DESKTOP_UPDATES = "core"
    $env:VELAROS_DESKTOP_UPDATE_CHANNEL = "stable"  # 安装包默认通道；用户可在设置中切换
    bun run scripts:run package:win:both
    node scripts/publishing/publishReleaseCandidates.mjs --installers-dir artifacts/desktop --channel stable --stage-platform win32-x64 --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop
    node scripts/publishing/publishReleaseCandidates.mjs --finalize-staged --catalog artifacts/release-metadata/candidate-catalog.json --channel stable --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop

Windows 发布机不得调用 macOS package 命令；macOS 发布机也不得交叉构建 Windows 安装器。
Linux 使用相同 staged/finalize 合同，把 `package:win:both` 与 win32-x64 分别替换为 `package:linux:both`
与 linux-x64。

### 同一 tag 的双规格目录

所有平台写入 `desktop-v<version>`。每个平台的回执名为 `staged-desktop-v<version>-<channel>-<platform>-<arch>.json`，顶层有 `kind: "software"`、版本、渠道、平台、架构和源提交。产物行和两条更新说明均显式登记 `softwareProduct`。Pro 使用 `desktop`，Lite 使用 `desktop-lite`。

下表中 `<Edition>` 取 `Lite` 或 `Pro`，`<v>` 为 `package.json` 的版本。

| 平台 | 各版安装器 | 完整更新兜底 | 共用的 `update-package` | 配对 YAML |
| --- | --- | --- | --- | --- |
| macOS arm64 | `VelarOS-<Edition>-<v>-arm64.dmg` | `VelarOS-<Edition>-<v>-arm64-mac.zip` | `VelarOS-Core-<v>-arm64-mac.zip` | `latest-mac-Core-<Edition>-<v>.yml` |
| Windows x64 | `VelarOS-Setup-<Edition>-<v>-x64.exe` | `VelarOS-<Edition>-<v>-win-x64.zip` | `VelarOS-Core-<v>-win-x64.zip` | `latest-Core-<Edition>-<v>.yml` |
| Linux x64 | `VelarOS-<Edition>-<v>-x64.AppImage` | 本规格的安装 AppImage | `VelarOS-Core-<v>-x64.AppImage` | `latest-linux-Core-<Edition>-<v>.yml` |

安装器为 `installer`，完整 ZIP 和核心包为 `update-package`，YAML 及每份完整包对应的 blockmap 为 `update-metadata`。Linux 的核心包登记 `format: "appimage"`。三平台分别有 11、9、5 份物理分发文件。每个平台的两条 core 记录使用同一 GitHub asset ID、文件名、大小和 SHA-256。完整三平台目录共 28 条逻辑记录。

两份 YAML 的顶层 `files`、`path` 和 `sha512` 保留各自完整包的兜底，Windows 还列出完整更新 ZIP。`velarosCore.profile` 标识本规格，`url`、`seedId`、`size` 和 `sha512` 指向同一平台的共享 core。原生 stage 会读磁盘实物核对这些字段，签名目录为每份 YAML 单独记录 SHA-256。

macOS 的配对 YAML 通过 `velarosCoreReuse` 携带最终签名并完成公证的核心 ZIP 块清单。Platform 宿主包以条目压缩起点为准，每 64 KiB 记录一个 SHA-256。更新器用本机 Electron 框架和原生模块重建压缩流，复用摘要一致的块，对缺失区间发起范围请求。组装后仍核对整个 ZIP 的长度和摘要。清单随现有 YAML 验证，无需新增发布资产。

macOS 候选构建从同一通道上一份完整的已签名候选读取运行时包。构建核对目录签名、完整 ZIP 摘要及 Apple 签名公证。依赖清单和普通文件一致、原生文件各架构的签名代码摘要一致时，复用原始签名字节与原始清单，让签名时间戳的变化不生成新种子。依赖或代码实际变化时生成新种子，客户端在下次完整更新时安装。

客户端用相同的 `product=desktop`、`profile` 与 `channel` 订阅 `/v1/releases/events` 和读取 `/v1/releases/current`。某一规格被激活后，只触发该规格的订阅。客户端核对 Cloud 已验证的目录与本机种子后选择共享核心包。无法复用种子时，原生更新器读取本规格 YAML 的原始完整更新。稳定渠道从 GitHub 恢复下载时，两版均使用 `desktop-v<version>`。

### 汇总与恢复

`--finalize-staged` 合并同版本、同渠道、同源提交的全部就绪平台。`--require-staged-platform` 可重复使用，用于声明必须到场的平台。仅发布 Windows 时也需该平台的两套首装介质和 core。后续平台可加入同一目录，既有二进制的 asset ID 会保留。

1. 原生 stage 先上传分发文件，平台回执最后写。相同回执和远端文件大小、摘要均匹配时，会跳过重新构建。
2. 若 stage 中途失败，用同一提交的原始产物重跑。默认只补传缺失文件，同名不同内容会拒绝。平台回执中出现其他版本、渠道、提交、缺少一版或 core 两行不一致，都无法进入汇总。
3. finalizer 写入 `catalog-desktop-v<version>-<channel>.json`，最后写 `candidate-desktop-v<version>-<channel>.json`。本地 `artifacts/release-metadata/candidate-catalog.json` 与远端签名目录内容一致。若仅需补写目录或完成回执，使用相同源提交的 `--finalize-staged`。

### catalog 签名与官网 current

Cloud 校验 Ed25519 签名。签名覆盖递归按键排序后的 `{schemaVersion, releaseNotes, artifacts}` 和显式提供的 `replaceExisting`。macOS 两份证明分别绑定本规格所有文件，DMG 和 ZIP 为 `notarized`，YAML 和 blockmap 为 `verified`。Windows/Linux 允许沿用现行的未签名原生包策略，其大小、摘要及产品归属仍在签名目录内。

部署支持双规格目录的 Cloud 后，在 Cloud 仓库使用同一版本、渠道和 tag，分别预检再按顺序发布两个产品。下例使用普通可选更新，`version` 指向本次候选版本。

```bash
for product in desktop desktop-lite; do
  bun run release:software:production -- publish --product "$product" \
    --version "$version" --tag "desktop-v$version" --channel stable --update-policy optional --dry-run || break
done
```

正式切换时按同一顺序去掉 `--dry-run`。两个产品的 current 均切换后，官网分别读取 `product=desktop&profile=pro` 与 `product=desktop&profile=lite` 的结果，只展示目标平台、架构、渠道的 current 安装器，下载走 Cloud 返回的 `/v1/releases/download/<id>`。

本地发布回归用 `bun run test -- tests/scripts/publishing/dualDesktopRelease.test.mjs`。测试调用正式 publisher 并注入内存 GitHub Release 与临时签名身份，覆盖分阶段合并、重试和拒绝混版。

### Platform 独立宿主包

Desktop 和 ADE 通过 GitHub Releases 直接安装 `@velaros-ai/host-runtime`，共用官方归档、更新、Agent 执行和会话投影。主进程构建时内联该包，因此它列在 `devDependencies`。基础包仍由宿主提供。升级时同步更新 `package.json`、`bun.lock` 和 `resources/runtime-snapshot.json` 中的发布来源与摘要，执行冻结安装、宿主包校验和产品回归。打包脚本从 `@velaros-ai/host-runtime/desktop/` 解析本产品的 Windows 更新资源。
