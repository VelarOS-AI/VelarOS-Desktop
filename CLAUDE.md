# VelarOS-Desktop — AI 会话须知

## Benchmark 练习场(关键词:跑分 / 回归门 / 电池 / agent-lab / 摩擦扫描)

用户说"跑个分""过一下回归门""跑摩擦电池"之类,指的是 `tools/agent-lab/` 的 agent benchmark 练习场。先读 [tools/agent-lab/README.md](tools/agent-lab/README.md),核心:

```bash
bun tools/agent-lab/run.mjs              # 列套件
bun tools/agent-lab/run.mjs friction     # 摩擦回归门(默认门,三大空间连续旅程,基线=零调用失败)
bun tools/agent-lab/run.mjs quick        # PR 级(=friction)
bun tools/agent-lab/clean.mjs --apply    # 清理测试会话垃圾(需先停 app)
```

前置:app 正在运行(`bun run dev`)。改动 agent 链路(工具/提示词/上下文/派发)后必过 `friction` 门。
形态铁律:测试只写「同一会话持续推进一个任务」的连续旅程电池,不写散装单测/逐案例开会话的探针(scenarios 层已退役)。

## 质量门策略

质量保障两层,没有第三层:
1. **构建期检查**(`bun run check`):架构守卫/脚本规范/迁移/**schema 完整性**(`check:schemas`,拦工具零参数退化+browser 模型面保形基线)/lint/typecheck。重要规则一律内置成检查,不写易腐的单测。
2. **agent-lab 真机跑分**(见上)。

仓库**不设单测层**(tests/ 已整体退役:产品演化快,临时测试很快过时);不要新建测试目录,需要锁的规则做成 check 链检查或 agent-lab 场景。

## 文档约定

**团队知识一律写 `docs/`(或工具目录内 README)并挂进 docs/readme.md 索引**。每个人/每个 AI 实例的 `.claude` 文件夹互不相通——私有记忆只能当个人工作缓存,任何别人可能需要的结论、坑、决策必须落仓库文档,否则等于没写。

## Agent 链路开发约定

- 新工具参数用宽容原语拼(`packages/core/src/utils/ForgivingSchema.ts`),铁律与单源契约清单见 [docs/agent-execution-hardening.md](docs/agent-execution-hardening.md)。
- 合并"看起来重复"的代码前读该文档的否决判决与坑清单(io:'input'/export-from 作用域/core dist 重建等)。
- 可能有并行开发实例(codex)在同仓工作:提交前必查 `git diff --cached --name-only`(它会把 WIP 暂存进 index);共改文件用 hunk 级过滤 + `--no-verify`。
