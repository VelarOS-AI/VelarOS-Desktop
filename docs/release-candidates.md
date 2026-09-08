# 本机原生平台 Release 候选链路

## 当前发布策略

Desktop 的原生包只允许在对应平台的受控发布机上构建、签名、验证和上传：

- Apple Silicon Mac 只产生并上传 darwin-arm64。
- Windows x64 发布机只产生并上传 win32-x64。
- Linux x64 发布机只产生并上传 linux-x64。
- 每台发布机在上传自己的 immutable staged 回执后，使用同一 source commit 和同一 catalog
  attestation 身份在本地重新汇总当前已经就绪的平台。

GitHub Actions 发布路线已关闭。.github/workflows/release.yml、
.github/workflows/release-plugins.yml 和 .github/workflows/finalize-staged-release.yml
均没有触发器；旧 scripts/publishing/dispatchReleaseCandidates.mjs 只会返回禁用错误。
不得从 Actions 页面触发构建、上传或 catalog 汇总。

公开候选仍托管在 VelarOS-AI/VelarOS-Releases。GitHub 只承担静态 Release API 与下载，
不承担任何构建任务。Cloud 的 production current 切换是候选上传后的独立串行步骤。

## 共同前置条件

1. 所有平台必须从同一个已提交、已 push 的 source commit 构建。发布入口会拒绝 dirty tree
   或与 upstream 不一致的提交。
2. 发布机已安装 Bun、Node 和 gh，并且 gh auth token 对
   VelarOS-AI/VelarOS-Releases 有 Release 写权限。
3. 当前 Desktop 版本在 package.json 中唯一确定；脚本不会自动改版本或覆盖已有不同字节。
4. resources/release-notes/desktop.json 必须为当前版本提供一份中英文更新说明。
5. catalog 签名使用同一个 Ed25519 身份。私钥只保存在各受控发布机的凭据存储中，
   不提交、不打印，也不通过命令行参数传递。
6. 目标仓库必须保持 Public；发布器在任何写操作前都会再次验证。

同版本若已出现不同 SHA-256，默认立即失败。只有修复线上坏包且经过明确授权时才允许
--replace-existing；它只适用于 Desktop 软件，不适用于插件。

## macOS 本地发布

发布 Mac 需要：

- Developer ID Application 证书和与 Team ID 匹配的 provisioning profile；
- notarytool Keychain profile，默认名称 velaros-notary；
- Keychain account mac-local-release 下的三个 generic-password 条目：
  - com.velaros.release.attestation.key-id
  - com.velaros.release.attestation.private-key
  - com.velaros.release.attestation.public-key

入口只从 Keychain 读取 catalog 密钥，并只把值注入本地 publisher 子进程。它不会读取
GitHub Actions variable 或 secret。Release API token 默认来自 gh auth token。
若发布机需要指定非默认 Keychain 搜索路径，可仅在本次命令设置
VELAROS_RELEASE_KEYCHAIN_PATH；脚本不会固化用户目录。

预检：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --check-only

正式构建、签名、公证、staged 上传和本地 catalog 汇总：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable

构建验证但不上传：

    APPLE_KEYCHAIN_PROFILE=velaros-notary VELAROS_RELEASE_KEYCHAIN_PATH="$HOME/Library/Keychains/login.keychain-db" bun run release --channel stable --dry-run

macOS 正式入口依次执行：

1. release:1.0、bundle budget、release security 和正式图标生成；
2. electron-builder Developer ID 签名、hardened runtime、应用公证和启动烟测；
3. DMG Developer ID 签名、公证、stapler、hdiutil、codesign 与 Gatekeeper 校验；
4. 解包 updater ZIP，并再次验证内含应用的签名、公证票据和 Gatekeeper；
5. 重算并比对 DMG/ZIP blockmap 与 latest-mac.yml；
6. 生成绑定最终 SHA-256 的 mac-release-attestations.json；
7. 上传五个 darwin-arm64 资产和 staged 回执；
8. 从全部同 source commit staged 回执重建候选，使用本地 Ed25519 私钥签署 catalog，
   最后上传 candidate 完成回执。

最终本地汇总写入 artifacts/release-metadata/candidate-catalog.json。

## Windows 本地发布

Windows 发布机必须 checkout 与 macOS staged 回执相同的 source commit，并保持 clean/upstream
一致。签名或验证 attestation 必须由 Windows 上的真实校验步骤生成；不得手写状态。

在 PowerShell 中，先由本地凭据存储装载 catalog attestation 环境，再运行维护命令：

    $releaseCommit = git rev-parse HEAD
    $env:VELAROS_RELEASE_REPOSITORY = "VelarOS-AI/VelarOS-Releases"
    $env:VELAROS_RELEASE_REPO_TOKEN = gh auth token
    bun install --frozen-lockfile
    bun run scripts:run package:win
    node scripts/publishing/publishReleaseCandidates.mjs --kind software --installers-dir artifacts/desktop --channel stable --stage-platform win32-x64 --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop
    node scripts/publishing/publishReleaseCandidates.mjs --finalize-staged --kind software --catalog artifacts/release-metadata/candidate-catalog.json --channel stable --source-commit $releaseCommit --source-repository VelarOS-AI/VelarOS-Desktop

Windows 发布机不得调用 macOS package 命令；macOS 发布机也不得交叉构建 Windows 安装器。
Linux 使用相同 staged/finalize 合同，把 package:win 与 win32-x64 分别替换为 package:linux
与 linux-x64。

## staged、catalog 与不可变规则

- Desktop tag 为 desktop-v<version>。
- staged-*.json 只证明一个平台的资产已绑定 source commit、SHA-256、大小和签名状态。
- catalog-desktop-v<version>-<channel>.json 是 Cloud 可信目录，必须带 Ed25519 attestation。
- candidate-desktop-v<version>-<channel>.json 是最后上传的完成回执。
- 后续平台使用相同 source commit staged 后，本地 finalizer 会保留既有平台并增量刷新
  catalog 与完成回执；已经上传的平台二进制保持不变。
- 只有 source commit、版本、文件名、大小与 SHA-256 全部相同的 staged 资产才可复用。
- 当前通道未凑齐全部平台不构成通道冲突；真正存在另一个 channel 的完成回执才拒绝续传。
- 中断后先检查远端 staged 回执。只有文件缺失、损坏、身份变化或签名/公证明确定失败，
  才重新构建该平台。

软件资产保留如下：

| 文件                                   | artifactRole    | format     |
| -------------------------------------- | --------------- | ---------- |
| macOS DMG、Windows EXE、Linux AppImage | installer       | 对应扩展名 |
| macOS ZIP                              | update-package  | zip        |
| latest YML                             | update-metadata | yml        |
| blockmap                               | update-metadata | blockmap   |

主程序不携带 codegraph、markitdown、computer-use、whisper、LanceDB、Claude Agent SDK 或
ChatGPT 扩展；这些资源继续由独立插件产物分发。

## catalog 签名边界

macOS attestation 文件由 finalizer 在实际验证成功后生成，格式为 schemaVersion=1，
每项同时记录最终 SHA-256 和 signatureStatus。DMG 与 ZIP 为 notarized，两个 blockmap
和 latest-mac 元数据为 verified。publisher 只接受哈希完全匹配且格式允许的状态。

Cloud catalog 签名内容是递归键排序后的 canonical JSON
{schemaVersion, releaseNotes, artifacts}。catalog 私钥必须是 Ed25519 PKCS8 DER base64，
key id 与私钥必须成对提供。Cloud 只信任部署侧已配置的对应公钥。

## Cloud production

候选上传完成后，Agent 再在 Cloud 仓库运行维护的 release:software:production 命令，
精确同步目标 product、version、tag 并切换 current。该步骤不得与多个产品并发执行。
Desktop 本地发布脚本只生成和上传候选，不直接切换官网 current。

Cloud 持久化 GitHub tag 与 asset ID，并使用独立只读凭据实时获取下载响应；发布机的
Release 写 token 和 catalog 私钥不会下发给 Cloud、Website 或客户端。
