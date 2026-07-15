# VelarOS Desktop 项目协作规范

## 发布、签名与 Apple 公证

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。以上字段一致时就是同一份产物，必须复用，不得因为所在目录、上传状态、远端清单状态或工作流状态不同而重新构建、签名或公证。
- 执行 `package:mac` 或 `bun run release` 前，必须先检查 `release/`。若目录中混有其他版本的 DMG、ZIP、blockmap 或 `latest-mac*.yml`，先把旧版本移出候选收集目录，再开始耗时构建，避免构建完成后才因混版资产失败。
- 已完成签名、公证并通过 SHA-256 校验的当前版本资产必须保留。上传失败、DNS 失败、目录整理失败、catalog/manifest 生成失败、GitHub Actions 失败或 GitHub 计费失败，都只恢复失败的阶段，不得从 macOS 打包阶段重新开始。
- 重试时先检查本地 staged manifest、远端 staged manifest 和现有 Release 资产。只要它们与当前产物身份一致，就直接补传缺失资产、补写清单或重跑远端 Windows/Linux 工作流。
- 只有源码提交或版本发生变化、文件缺失/损坏、SHA-256 不一致，或者签名/公证验证明确失败时，才允许重新构建并再次提交 Apple 公证。
- 正常功能发布必须提升版本。`--replace-existing` 只用于修复已经发布的同版本坏包；它不代表允许对内容未变化的 macOS 资产重复公证。
- 更完整的操作说明见 [`docs/packaging.md`](docs/packaging.md) 和 [`docs/release-candidates.md`](docs/release-candidates.md)。
