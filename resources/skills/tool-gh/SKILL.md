# GitHub CLI

用 gh 跟进 Issue、审查拉取请求和排查 Actions 构建失败。

先检查 `gh auth status`，不要显示令牌。用 `gh pr list -R OWNER/REPO`、`gh issue list`、`gh run list` 读取状态。创建、评论、合并或重跑前核对目标并取得授权。

缺失时用 `velaros:environment` 的 `prepare({tool:'gh',reason:'任务用途'})`，成功后用返回路径继续，不重复注册，不输出凭据。
