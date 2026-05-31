# App 测试（`src/test`）

Bun runner，入口 `bun test src/test`（内部 `scripts:run test:app`）。各发布型 package 的契约测试在 `packages/*/test/`，用 node:test 对 dist，不走这里。

## 目录与物理归属

| 目录 | 测什么 |
| --- | --- |
| `archGuard/` | arch-guard 规则与 fixer 行为 |
| `domain/` | 领域服务（execution、memory、workspace、devWorkbench、knowledge） |
| `main/` | Electron 主进程（agent、tools、events、model…） |
| `renderer/` | 渲染层纯逻辑（hooks、utils、features） |
| `services/` | 服务层（team、solo、memory、chat） |
| `shared/` | 跨进程契约与 shared utils |
| `storage/` | 持久化与 SQLite |
| `tools/` | 工具注册表与 collections |
| `quality/` | quality.config 等元测试 |
| `packageScripts/` | 根脚本注册契约 |
| `setup/` | Bun preload（非测试） |
| `support/` | 共享 helper/fake（非测试） |

执行属性（unit / contract / integration…）由 `quality.config.mjs` 的 suite 表达，不靠再拆一层目录。

## 单文件运行

```bash
bun test src/test/domain/execution/ExecutionService.test.ts
node scripts/quality/run-test-file.mjs src/test/shared/extensions.test.ts
```

本地网页控制台（`bun run quality:console`）→ **单文件** 视图可搜索、按分组浏览、点击运行。

## 文件头规范（`@test-meta`）

新测试或改动较大的文件，请在首个 import 之前加块注释，供控制台与目录扫描展示说明：

```ts
/**
 * @test-meta
 * title: ExecutionService
 * summary: 执行服务生命周期、状态转换与边界锁。
 * area: domain
 */
```

- `title`：控制台显示名；省略则用文件名 humanize。
- `summary`：一句话说明测什么；省略则取首个 `test('…')` 标题。
- `area`：可选，覆盖路径推断的分组。

定点覆盖（不便于改源文件时）写在 `scripts/quality/test-catalog.overrides.mjs` 的 `FILE_OVERRIDES`。

批量生成/刷新全部文件的 `@test-meta`：

```bash
node scripts/quality/sync-test-meta.mjs --write        # 只补缺失
node scripts/quality/sync-test-meta.mjs --write --force  # 全部重写
```

## 命名

- 默认：`PascalCase.test.ts`（与被测类型同名）。
- 辅助/纯函数：`*.utils.test.ts`。
- ViewModel / 状态：`*.model.test.ts`。
- Package 发布契约：`*.test.mjs`（仅 `packages/*/test/`）。

## 支撑代码

- App 级 helper：`src/test/support/`（不跨发布边界）。
- Agent eval：`tests/eval/support/`。
