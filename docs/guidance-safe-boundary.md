# 引导输入的安全边界

Desktop 对固定 `@velaros-ai/agent@9.9.4` 维护 Bun 补丁。引导立即通过现有 `inputWrites` 串行归档并返回接纳回执；主模型请求不因引导取消，完整响应结束后才在下一轮应用。接纳与应用是不同阶段，只有输入进入持久化的 model-request 才发送 input-applied。

## 旧响应与工具

主模型的 attemptSignal 不再订阅 turnSignal，但保留运行级取消、请求结束清理和截止时间。用户明确停止仍会取消请求。

模型结束后如有 pending 输入（包括尚未完成落盘的 steering），旧响应的工具不派发。acknowledge 和 executing 状态事件都可能异步交出控制权，补丁在它们之后复查 pending，直到 execution.invoke 调用前的最后边界。已经进入 invoke 的批次属于已提交执行，不撤销、不重放；其 executionId、工具回执和后台 finalizer 继续由 Runtime 管理。

steer 仍使 turnSignal 失效：它用于唤醒工具返回窗口、后台等待以及使旧完成验收失效，不再用于抢占主模型请求。保留 appendGoal 与完成 CAS 保护；若完成已获胜，引导必须明确拒绝而不是静默丢失。输入落盘失败仍可终止运行，不能吞掉存储故障。

## 维护路径边界

此补丁只保证主业务模型请求不因引导取消，不宣称所有模型支线都不取消。ActLoop.frame 的 maintenanceSignal 仍包含 turnSignal，并传到 frames.maintain；RuntimeSession 会继续传给封段、叙事和 ContextMaintenance.maintain。整理支线可以使用模型，仍可能被引导抢占。这里保留既有维护失效语义，避免把过期整理结果写回。未来若扩展不取消要求到整理支线，需要单独设计结果版本校验并补支线竞态测试。

## 固定快照与补丁交付

原始 runtime-snapshot 归档、SHA-256、SHA-512 和来源身份保持不变。补丁由 `package.json` 与 `bun.lock` 的 patchedDependencies 指向，随仓库交付，不依赖手工修改 node_modules。

此依赖来自本地 tgz，不是 registry semver。Bun 生成的补丁键绑定完整归档路径（含内容哈希）；不可直接改为 `@velaros-ai/agent@9.9.4` 后假设它会应用。维护时使用 `bun patch node_modules/@velaros-ai/agent --ignore-scripts`，修改后 `bun patch --commit node_modules/@velaros-ai/agent --ignore-scripts`。升级快照后必须重新审计补丁适用性，不能自动沿用旧包补丁。

发布前通过 `bun install --frozen-lockfile` 验证重装可应用补丁，并检查安装包实际包含修改后的 agent。上游固定快照纳入等价修复后，删除此补丁与登记项并重新验证。

## 回归入口

`tests/scripts/conversation/runtime.test.mjs` 覆盖在途请求不取消、并发引导 FIFO 且只应用一次、旧响应工具不派发、明确停止后保留未应用输入；原有问题等待解除、取消清理及异步脚本生命周期测试继续保留。测试由 `scripts/checks/runTests.mjs` 的递归规则发现。

针对性运行：

```sh
node --test --test-name-pattern="guidance|cancel interrupts model|async script completion|confirmation identity" tests/scripts/conversation/runtime.test.mjs
```

完整 conversation 回归和生产安装包验收应在发布门禁中继续执行；针对性通过不等于全部测试或真实供应商网络行为已覆盖。
