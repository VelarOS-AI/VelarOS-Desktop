# VelarOS Desktop 项目协作规范

## 产品定位与对外表达

- VelarOS 的品牌终局是属于个人的 AI 操作系统，以及围绕 VelarOS Kernel 生长的完整 AI 应用生态。
- VelarOS Kernel 是让不同 AI 应用快速复用执行、能力、记忆、权限、上下文、状态与 API 的共同内核。
- VelarOS Desktop 是首款真实产品、桌面 Shell、内核验证产品和 reference product；它必须认真建设，但不能反向定义 VelarOS 的最终边界。
- Workbench、系统/项目/浏览器工作区都是 Desktop 的具体产品面，不得用“AI 工作台”“桌面 Agent 工具”或“三个工作区的集合”回答“VelarOS 是什么”。
- 官网、客户端引导、SEO、客服知识和法律材料必须同时区分品牌终局、Kernel 根基与当前可交付的 Desktop，不能用阶段性功能替代品牌定位，也不能把未来能力伪装成已经发布。

## 发布、签名与 Apple 公证

- macOS 候选产物以 `source commit + version + platform + fileName + sizeBytes + SHA-256` 作为唯一身份。以上字段一致时就是同一份产物，必须复用，不得因为所在目录、上传状态、远端清单状态或工作流状态不同而重新构建、签名或公证。
- 执行 `package:mac` 或 `bun run release` 前，必须先检查 `release/`。若目录中混有其他版本的 DMG、ZIP、blockmap 或 `latest-mac*.yml`，先把旧版本移出候选收集目录，再开始耗时构建，避免构建完成后才因混版资产失败。
- 已完成签名、公证并通过 SHA-256 校验的当前版本资产必须保留。上传失败、DNS 失败、目录整理失败、catalog/manifest 生成失败、GitHub Actions 失败或 GitHub 计费失败，都只恢复失败的阶段，不得从 macOS 打包阶段重新开始。
- 重试时先检查本地 staged manifest、远端 staged manifest 和现有 Release 资产。只要它们与当前产物身份一致，就直接补传缺失资产、补写清单或重跑远端 Windows/Linux 工作流。
- 只有源码提交或版本发生变化、文件缺失/损坏、SHA-256 不一致，或者签名/公证验证明确失败时，才允许重新构建并再次提交 Apple 公证。
- 正常功能发布必须提升版本。`--replace-existing` 只用于修复已经发布的同版本坏包；它不代表允许对内容未变化的 macOS 资产重复公证。
- 更完整的操作说明见 [`docs/packaging.md`](docs/packaging.md) 和 [`docs/release-candidates.md`](docs/release-candidates.md)。
