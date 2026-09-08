# 公开 Release 候选链路

## 平台独立完成

Desktop 的 macOS、Windows 与 Linux 原生包分别形成 immutable staged 回执。最终发布会发现并合并当前已经就绪的平台；任一平台尚未构建或 runner 失败，不再阻止其他平台生成签名 catalog、完成回执和 Cloud 候选。后续补发同一版本的其他平台时，发布器会重新验证全部 staged 资产并增量刷新 catalog，已经发布的平台二进制保持不可变。

这条链路把 Desktop 主程序和资源插件作为两条独立产物线构建，并分别上传到组织统一的公开 GitHub 仓库。GitHub 中的产物是 `prerelease` 候选；Agent 使用 Cloud 的生产发布命令精确同步并设置官网和应用内市场的当前版本。

## 一次性准备

1. 使用组织内的 **Public** 仓库 `VelarOS-AI/VelarOS-Releases`。仓库需要有默认分支；不要把源码、环境文件或 token 提交进去，也不要用 Git LFS 存发行文件。
2. 在 `VelarOS-Desktop` 仓库的 Actions variables 中配置：
   - `VELAROS_RELEASE_REPOSITORY=VelarOS-AI/VelarOS-Releases`
   - `VELAROS_RELEASE_ATTESTATION_KEY_ID`：当前 Ed25519 发布密钥 id，例如 `release-2026-01`；与私钥 secret 同时配置。
   - `VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS`：可选的旧 `keyId:base64-SPKI` 公钥集合，只用于密钥轮换后继续验证历史 catalog。构建计划始终从当前私钥派生当前公钥。
3. 在 GitHub 仓库设置中创建 `release-candidates` Environment，把它作为部署记录和发布 secret 的隔离边界；真实上传由 `confirm_upload` 门禁控制，Cloud 发布由 Agent 的精确产品、版本和 tag 命令控制。
4. 在 `release-candidates` Environment 的 Actions secrets 中配置：
   - `VELAROS_RELEASE_REPO_TOKEN`：只授权目标公开仓库 `Contents: Read and write` 的 fine-grained token。源码仓库的默认 `GITHUB_TOKEN` 不能跨仓库写 Release。
   - `VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY`：可选的 Ed25519 PKCS8 DER base64；只在产生可信状态的 catalog 时配置。
5. 发布用 Mac 在本机钥匙串安装 Developer ID Application 证书，并按 [`docs/packaging.md`](./packaging.md) 配置 `APPLE_KEYCHAIN_PROFILE`。Apple 证书和公证凭据不再进入 GitHub Actions。
6. 本机执行 `gh auth login`，并确保当前 token 对目标公开 Release 仓库有写权限；也可以只在本机设置 `VELAROS_RELEASE_REPO_TOKEN` 覆盖 `gh auth token`。
7. Cloud 匿名读取公开 Release 资产；写入凭据仅留在发布环境，绝不下发给 Cloud、Website 或客户端。

上传器会在任何写操作前查询目标仓库；只要仓库不是 `public` 就会直接失败。

工作流中的第三方 Actions 都固定到完整 commit SHA；PAT、ingest token、attestation 私钥、变量和 channel 只注入自有 Node publisher step，不会暴露给 checkout、artifact 下载或 catalog 上传步骤。

## 一键构建和上传

日常发布只需在干净、已推送的分支执行：

```bash
bun run release --channel canary
```

只有在修复已经上线的同版本 Desktop 坏包时，才允许显式替换：

```bash
bun run release --channel canary --replace-existing
```

该参数只替换 Desktop 三个平台资产，不允许覆盖插件。上传器会先移除旧完成清单，逐个
删除并重传内容变化的 GitHub asset，最后生成带 `replaceExisting: true` 的 Cloud 清单；
Cloud 原位更新同版本记录并保留当前版本状态。未传该参数时仍严格执行不可变规则。

这个命令先检查版本、clean tree、upstream、Apple Silicon 宿主、`gh auth`、Apple 公证 profile、Actions variable、远端发布 secret 和目标仓库公开性。然后它把 macOS Desktop 与变化插件分别 staged，再按需触发两条互不混跑的工作流：`Release Desktop` 只处理 Windows/Linux 主程序，`Release Plugins` 只处理逐个版本检查后仍需构建的插件 ID。各平台直接上传自己的 staged 资产；汇总 job 校验三个 staged 清单的 SHA-256、大小和 source commit，先上传带 Ed25519 attestation 的 `catalog-*.json` Cloud 可信目录，再把 `candidate-*.json` 作为最后一笔完成回执。

每次 Desktop 发布还必须先在 [`resources/release-notes/desktop.json`](../resources/release-notes/desktop.json) 为当前版本补齐中英文更新说明。上传器会把说明写入 staged manifest、最终候选 manifest 和 Cloud catalog，并纳入 Ed25519 签名；当前版本缺少说明、同一版本重复、或中英文条目不对应时，发布会在上传前失败。Cloud 管理员正式启用该版本后，更新说明才会出现在官网历史页。

它不会自动改版本、提交或 push。可以用 `--check-only` 只预检；`--dry-run` 会在本机验证 macOS、在 Actions 验证 Windows/Linux，但不会访问或修改目标 Release 仓库。中途中断后重跑会复用同一 commit 已上传的 macOS staged 资产，不会重复等待 Apple 公证。

### 失败恢复规则

- macOS 文件的复用身份是 `source commit + version + platform + fileName + sizeBytes + SHA-256`。身份一致时，本地文件、staged 文件和 Release 资产是同一候选，不因目录或上传状态不同而重新构建。
- 在任何签名/公证开始前，先清理 `artifacts/desktop/` 中其他版本的可收集资产；当前版本已经公证的文件不得在恢复过程中删除或覆盖。
- 上传、DNS、目录、manifest/catalog、Actions 或 GitHub 计费失败，均从失败阶段继续：补传资产、补写 staged manifest，或重跑同一 source commit 的 Windows/Linux 工作流。
- 只有文件缺失/损坏、SHA-256 不一致、source commit 或版本变化，以及签名/公证验证明确失败，才允许回退到 macOS 构建和 Apple 公证。
- `--replace-existing` 只改变已发布同版本坏包的远端替换权限，不改变上述复用判据；内容一致的文件仍然直接复用。

通常只运行本机 `bun run release`。需要单独恢复某条通道时，GitHub Actions 提供 **Release Desktop** 与 **Release Plugins** 两个手动工作流：

- Desktop 的 `channel` 只支持 `stable` 或 `canary`，并在三平台构建时写入安装包。相同版本不能跨通道复用或提升；要改变通道必须提升版本并重新构建。插件仍保留独立的通道策略。
- `dry_run=true` 只负责远端 Windows/Linux 构建验证；完整的一键 dry-run 仍应从本机执行上面的命令，以同时验证本机 macOS。
- `confirm_upload` 默认是 `false`。只有 `dry_run=false` 且显式设置 `confirm_upload=true`，才会创建公开仓库中的 published prerelease 候选并上传资产；两者都为 `false` 时工作流会在构建前失败。

真实发布不要直接从 Actions 页面起跑：必须先由同一 source commit 的本机步骤上传 `darwin-arm64` staged 资产。缺少 staged 清单时，远端最终发布会失败，而不会伪造一个只有 Windows/Linux 的完整候选。

工作流只支持手动 `workflow_dispatch`，推送分支或 tag 都不会自动发布。

本机和远端都会先查询公开 GitHub Release。只有完成回执、匹配的 catalog、catalog 签名和每个远端资产摘要全部通过校验，Desktop 或单个插件版本才会跳过；单独存在旧完成文件的中断发布会继续恢复。插件仍逐个按 `plugin id + version` 判断，变化项继续，全部一致时整条 Plugins 工作流跳过。`staged-*.json` 只证明单个平台资产已按某个 source commit 就绪，不代表三平台完整；任一平台失败不会取消其他平台已经完成的 staged 上传，重跑可幂等复用。

Actions 中间构建产物只保留 1 天；最终二进制以公开 GitHub Release 为准。Cloud 导入清单和构建计划保留 7 天。

本地已有完整三平台产物时可以预检：

```bash
bun run scripts:run release:candidates --dry-run \
  --installers-dir artifacts/candidates/installers \
  --plugins-dir artifacts/candidates/plugins \
  --channel stable
```

本地 dry-run 不需要 token，也不会查询远端。它写出 `artifacts/release-metadata/candidate-catalog.plan.json`，该文件只是计划，不能导入 Cloud。

## 版本和不可变规则

- Desktop 版本来自根 `package.json`，tag 为 `desktop-v<version>`。
- 每个插件版本来自 `scripts/build/resourcePluginCatalog.mjs` 的发布版本源（CodeGraph 跟随依赖包版本），tag 为 `plugin-<id>-v<version>`。插件彼此独立；只提升一个插件版本时，其他插件会在构建前被跳过。
- Release 已有同名、同大小、同 SHA-256 的资产时跳过上传。
- 同一个版本下只要文件大小或 SHA-256 改变，脚本默认失败并要求提升版本号；只有显式
  `--replace-existing` 的 Desktop 故障修复流程可以删除并重传远端资产。
- 本机先上传不代表完成的 `staged-*-darwin-arm64.json`，内容绑定 source commit、平台资产 SHA-256 和大小。汇总端先上传 `catalog-*-<channel>.json`，随后把带 channel 的确定性 `candidate-*-<channel>.json` 作为最后一笔完整候选回执。Cloud 只读取带 Ed25519 attestation、GitHub asset ID 和完整校验信息的可信目录。三类清单各自只有一个职责，重跑时均可幂等复用。

主程序不携带 codegraph、markitdown、computer-use、whisper、LanceDB、Claude Agent SDK 或
ChatGPT 扩展；它们由 `plugins:build [ids...]` 独立构建，再由 `plugins:archive [ids...]` 归档。
ChatGPT 扩展制品只封装进 `chatgpt` 插件，版本与制品校验属于插件构建门禁；Desktop 候选中
不得再生成同一能力的 Mod 包。

软件资产全部保留，为后续自动更新预留数据：

| 文件                                            | `artifactRole`    | `format`   |
| ----------------------------------------------- | ----------------- | ---------- |
| macOS `.dmg`、Windows `.exe`、Linux `.AppImage` | `installer`       | 对应扩展名 |
| macOS `.zip`                                    | `update-package`  | `zip`      |
| electron-builder `latest*.yml`                  | `update-metadata` | `yml`      |
| electron-builder `.blockmap`                    | `update-metadata` | `blockmap` |
| 插件 `.tar.gz`                                  | `plugin-package`  | `tar.gz`   |

## Agent 命令发布到 Cloud

候选上传成功后会生成本地汇总文件 `artifacts/release-metadata/candidate-catalog.json`，同时把每个 Release 对应的 `catalog-*.json` 自动上传到公开候选仓库。Agent 随后直接运行 Cloud 的 `release:software:production` 命令完成精确同步、发布和线上校验，不需要打开管理后台，也不需要输入密码。目录主体是：

```json
{
  "schemaVersion": 2,
  "releaseNotes": [
    {
      "version": "0.1.0",
      "releasedAt": "2026-07-14",
      "title": {
        "zh": "首个产品验证测试版",
        "en": "First product validation build"
      },
      "added": {
        "zh": ["发布 VelarOS Desktop 首个可用测试版。"],
        "en": ["Released the first usable VelarOS Desktop test build."]
      },
      "fixed": { "zh": [], "en": [] }
    }
  ],
  "artifacts": [
    {
      "kind": "software",
      "version": "0.1.0",
      "channel": "stable",
      "platform": "darwin",
      "arch": "arm64",
      "assetId": "123456789",
      "fileName": "VelarOS-0.1.0.dmg",
      "sha256": "...",
      "sizeBytes": 123,
      "signatureStatus": "unsigned",
      "artifactRole": "installer",
      "format": "dmg",
      "githubTag": "desktop-v0.1.0",
      "sourceCommit": "..."
    }
  ],
  "attestation": {
    "algorithm": "ed25519",
    "keyId": "release-2026-01",
    "signature": "base64url-signature"
  }
}
```

`attestation` 可选。签名内容严格为递归对象键排序后的 canonical JSON：`{schemaVersion,releaseNotes,artifacts}`；数组顺序保持不变。没有发布密钥时只允许生成全部 `unsigned` 的候选 catalog。只要任一资产是 `signed`、`notarized` 或 `verified`，缺少私钥或 key id 就会失败。

上传器不再调用第二套 machine-ingest 或管理后台导入流程。Cloud 生产命令从公开 Release 读取 `catalog-*.json`，使用部署机已有的非交互凭据完成同步和发布，并在命令结束前校验当前版本。

Cloud 持久化 GitHub tag 与 asset ID，并使用独立的只读 GitHub 凭据实时取得下载响应；不会把会过期的 GitHub 重定向签名 URL 固化进 catalog。上传 token 与服务器下载 token 必须继续分离。

只要本次运行能解析 Git commit，catalog 内所有资产都会统一写入当前 `sourceCommit`，包括远端已存在而被跳过的资产。这样 GitHub 已有资产但 Cloud 尚未导入、以及部分上传后的恢复运行，都不会产生缺失或混合 commit。Cloud 对已存在记录忽略后续导入的 commit，继续保留第一次导入时的来源。

## 签名和公证

macOS 主程序已经强制 Developer ID 签名、hardened runtime 和 notarization。候选 catalog 仍只接受实际验证步骤生成的 `--attestations` 文件来提升状态；脚本不会根据文件类型自行伪造 signed、notarized 或 verified。

以后签名步骤验证成功后，可以让验证步骤生成 attestation JSON，再传入 `--attestations <path>`：

```json
{
  "schemaVersion": 1,
  "artifacts": {
    "VelarOS-0.2.0-arm64.dmg": {
      "sha256": "与候选文件完全一致的 64 位 SHA-256",
      "signatureStatus": "notarized"
    }
  }
}
```

文件 attestation 必须绑定当前文件 SHA-256，并遵守文件类型：macOS 只能标 `signed/notarized`，Windows `.exe` 只能标 `signed`，Linux `.AppImage`、`latest*.yml` 和 `.blockmap` 可在独立校验后标 `verified`。这份文件只能由实际的签名、公证或校验步骤生成，不能手改来绕过 Cloud 发布门禁。可信状态随后还必须由 catalog Ed25519 私钥整体签名。

Ed25519 密钥准备示例：

```bash
openssl genpkey -algorithm Ed25519 -out release-attestation.pem
openssl pkcs8 -topk8 -nocrypt -in release-attestation.pem -outform DER | base64
openssl pkey -in release-attestation.pem -pubout -outform DER | base64
```

第二条命令的输出保存为 GitHub secret，第三条输出配置到 Cloud。Cloud 公钥列表合同为逗号分隔的 `keyId:base64-SPKI`，例如：

```text
VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS=release-2026-01:<base64-SPKI>,release-2026-02:<base64-SPKI>
```

私钥文件不得提交到任何仓库；完成 secret 配置后应移入受控密钥存储或安全删除。

## 为什么 GitHub 是 prerelease，而不是 draft

目标仓库本身是私有的，普通用户无法直接查看。候选使用 `prerelease=true`、`make_latest=false`，这样 Cloud 的只读凭据可以稳定按 tag 和 asset ID 查询；是否在官网生效仍完全由 Cloud 的当前版本开关控制。不要让官网使用 GitHub 的 `releases/latest`。
