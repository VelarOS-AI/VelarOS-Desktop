# src/test/support

App 级（Bun runner）共享测试支撑：helper、factory、fake、fixture。

约束：

- 只服务 `src/test/**` 的 App 测试，**不跨发布边界**。各发布型 package 的测试支撑留在
  `packages/*/test/`，不要从这里共享，以免把可独立发布的包耦合到 App-only 工具。
- Agent eval 的跨切支撑在 `tests/eval/support/`，不放这里。
- 保持零业务依赖、可组合；优先扩展已有 helper 而不是为单个用例新建。
