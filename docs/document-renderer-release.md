# 文档渲染产品发布

源码与原生产物由 VelarOS-Desktop 维护。先执行 `bun run scripts:run check:document-renderer` 和 `bun run scripts:run build:document-renderer`。

## Document Renderer 原生发布

Document Renderer 只在目标原生系统本机发布。Apple Silicon macOS 只能处理 `darwin-arm64`，Windows x64 只能处理 `win32-x64`，Linux x64 只能处理 `linux-x64`。同一版本后续由另一台原生主机补齐平台时，finalize 会保留已经完成的平台身份，只添加本次平台。

真实发布需要以下仅进程内凭据：

- `VELAROS_RELEASE_REPOSITORY`：公开二进制仓库；未设置时从源码仓库变量读取。
- `VELAROS_RELEASE_REPO_TOKEN`：二进制仓库写入凭据；未设置时使用 `gh auth token`。
- `VELAROS_RELEASE_ATTESTATION_KEY_ID` 与 `VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY`：Ed25519 key id 和 base64 DER PKCS#8 私钥，用于签署本次 catalog。
- 可选的 `VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS`：逗号分隔的 `keyId:base64-DER-SPKI`，用于验证轮换前的 catalog。

不要把凭据写入仓库、命令参数或日志。macOS 还需设置 `VELAROS_RENDERER_CODESIGN_IDENTITY`（或 `VELAROS_HOST_CODESIGN_IDENTITY`），并准备 `APPLE_KEYCHAIN_PROFILE` 指向的 notarytool profile。凭据就绪后，从干净且已经推送的官方 `main` checkout 执行：

```sh
# Apple Silicon macOS
bun run scripts:run release:document-renderer:mac --channel stable --check-only
bun run scripts:run release:document-renderer:mac --channel stable

# Windows x64
bun run scripts:run release:document-renderer:win --channel stable --check-only
bun run scripts:run release:document-renderer:win --channel stable

# Linux x64
bun run scripts:run release:document-renderer:linux --channel stable --check-only
bun run scripts:run release:document-renderer:linux --channel stable
```

`bun run scripts:run release:document-renderer --channel stable` 是当前原生主机的等价入口。真实路径依次核验官方 origin、干净工作树和已推送 HEAD，执行冻结安装与完整 `bun run check`，在当前系统构建能力包；构建器会实际运行 staged runtime 的 `describe`，并要求其中的 product、protocol 与 version 精确匹配本次 package manifest，macOS 同时做 Developer ID 签名和公证。随后它在 `document-renderer-v<version>` published prerelease 下上传能力包和单平台 staged receipt，生成并上传带 Ed25519 attestation 的 `catalog-document-renderer-v<version>-<channel>.json`，最后上传 `candidate-document-renderer-<channel>.json` 作为完成标记。完成标记始终是最后一次远端写入。

本地产物位于 `release/document-renderer/`，本地 catalog 与完成清单位于 `dist-document-renderer/release/`。传输中断后重复运行同一命令会按源码身份、大小与 SHA-256 复用相同字节；不同字节默认拒绝覆盖，`--replace-existing` 只用于修复已确认损坏的同版本候选。`--dry-run` 只做前置核验，不构建、签名、公证、上传或 finalize。

若只需恢复已完成构建后的传输，可用同一组环境变量显式执行 stage 与 finalize；两条命令必须选择同一个当前原生平台：

```sh
node scripts/document-renderer/release-candidate.mjs stage \
  --channel stable \
  --platforms darwin-arm64 \
  --platform darwin-arm64 \
  --artifact-manifest release/document-renderer/document-renderer-artifact-darwin-arm64.json
node scripts/document-renderer/release-candidate.mjs finalize \
  --channel stable \
  --platforms darwin-arm64
```

Windows 或 Linux 恢复时，将两处平台和 artifact manifest 后缀一起替换为 `win32-x64` 或 `linux-x64`。stage 会重新计算本地字节摘要，finalize 会下载并验证远端能力包摘要、签署 catalog，再写完成标记；不依赖任何 Actions job。

