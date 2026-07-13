# VelarOS-Desktop — AI 会话须知

## Benchmark 练习场(关键词:跑分 / 回归门 / 电池 / agent-lab / 摩擦扫描)

用户说"跑个分""过一下回归门""跑摩擦电池"之类,指的是 `tools/agent-lab/` 的 agent benchmark 练习场。先读 [tools/agent-lab/README.md](tools/agent-lab/README.md),核心:

```bash
bun tools/agent-lab/run.mjs              # 列套件
bun tools/agent-lab/run.mjs friction     # 摩擦回归门(默认门,基线=零调用失败)
bun tools/agent-lab/run.mjs quick        # PR 级(friction+resilience)
bun tools/agent-lab/clean.mjs --apply    # 清理测试会话垃圾(需先停 app)
```

前置:app 正在运行(`bun run dev`)。改动 agent 链路(工具/提示词/上下文/派发)后必过 `friction` 门。

## 质量门策略

质量保障两层,没有第三层:
1. **构建期检查**(`bun run check`):架构守卫/脚本规范/迁移/**schema 完整性**(`check:schemas`,拦工具零参数退化+browser 模型面保形基线)/lint/typecheck。重要规则一律内置成检查,不写易腐的单测。
2. **agent-lab 真机跑分**(见上)。

`tests/` 目录按维护者决定**不再维护**(产品演化快,临时测试很快过时);不要在那里新增测试,需要锁的规则做成 check 或 agent-lab 场景。

## Agent 链路开发约定

- 新工具参数用宽容原语拼(`packages/core/src/utils/ForgivingSchema.ts`),铁律与单源契约清单见 [docs/agent-execution-hardening.md](docs/agent-execution-hardening.md)。
- 合并"看起来重复"的代码前读该文档的否决判决与坑清单(io:'input'/export-from 作用域/core dist 重建等)。
- 可能有并行开发实例(codex)在同仓工作:提交前必查 `git diff --cached --name-only`(它会把 WIP 暂存进 index);共改文件用 hunk 级过滤 + `--no-verify`。
