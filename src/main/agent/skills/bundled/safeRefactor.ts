const safeRefactorSkillMarkdown = `---
name: 安全重构执行
description: 重命名符号、移动文件、修改接口签名等牵连面大的重构时使用；用户说"重构/改名/挪文件"触发。
version: 1.0.0
---

# 安全重构执行

牵连面大的重构先摸清波及面、用语义工具执行、每步验证，可回滚。

## 工作流程

1. find_references / analyze_symbol_impact 摸清波及面，向用户报数（多少文件、多少调用点）再动手。
2. 优先语义级工具：rename_symbol、move_file_update_imports；禁止用裸文本替换做跨文件改名。
3. 每完成一步用 language_diagnostics 确认没有新增错误，再进行下一步。
4. 重构完成后用 ws_run_command 跑受影响的测试与类型检查。
5. git_diff 汇总全部变更请用户过目；中途失败用 ws_rollback 回到重构前状态，不要留半成品。

## 硬规则

- 一次重构会话只做一类变更（改名/搬移/签名），混合变更拆成多轮。
- 波及面超出用户预期（如影响公共 API）时先停下确认，不要顺手扩大范围。
`

export { safeRefactorSkillMarkdown }
