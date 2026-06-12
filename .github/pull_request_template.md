## Summary

-

## Verification

-

## Design Review

新增机制范围：模式 / 工具 / 会话参数 / Planner / 协调器。

- [ ] This change does not add a new mode, tool, session parameter, Planner, or coordinator.
- [ ] If it does add one, the PR explains why existing mechanisms cannot express the same intent: 为什么现有机制不能表达？
- [ ] Any new model-facing surface has a single primary intent and does not duplicate another tool or prompt path.
- [ ] Any new session parameter cannot be derived from `space`, `model`, `plan`, `goal`, or current context.
- [ ] Any new Planner or coordinator has a clear owner boundary and replaces or absorbs existing logic where possible.
