# 云端继任章程（老 Cloud → 接替者）

> 2026-08-07 产出。**这是判决与契约，不是进度报告。**
> 管辖范围：老后端 `VelarOS-Cloud`（`@velaros/cloud-workspace`）如何被 GPT 线的
> `VelarOS-Platform-API` 接替、什么时候才允许拔掉、以及 mod 市场这一新增能力的对外契约。
>
> **一句话纪律**：老 Cloud 是在产服务，**只能平替后退，不许先拔后补**。

---

## 一、为什么需要这份文档

现在有两个后端：

- **老 Cloud** = `/Users/mac/WebstormProjects/VelarOS-Cloud`，包名 `@velaros/cloud-workspace`。
  **在产**：席位/设备租约、账号快照、模型路由、发布分发等活数据都在它上面跑。
- **接替者** = GPT 线的 `VelarOS-Platform-API`。它在 GPT 的云端工作区，**未推送、本地不存在**。

两者之间没有任何机械约束：接替者可以宣称"我实现了账号面"，但没人能证明它覆盖了老仓的**每一个**
活能力。于是最危险的失败模式不是"接替者写得慢"，而是**"以为迁完了，其实漏了一项，拔掉才发现"**
——而那一项可能是设备租约，砖掉所有已登录客户端。

本章程的作用就是把"迁完了"从一句主观判断变成**可核对的机械门**。

---

## 二、商业模型（权威口径，2026-08-07 用户拍板）

写在最前面，因为它决定了市场与 entitlement 的形状：

- **桌面版软件完全免费**。kernel 与基础功能全开放，不设计划门。
- **当前唯一的付费物 = API（远程 Velar 服务）**。它**当前完全不对外开放**，对外开放尚远，
  **仅官方成员内部使用**。它不是"申请制付费服务"——现在没有任何对外申请通道。
- **特殊付费下载项**（付费官方插件）是**未来可能项**，不是现在的门。
- **mod 市场的 entitlement 只有两级**：公开档 / 官方成员档。这两级与"收费"无关，
  它表达的是**开放范围**，不是价格。

> 背景判决全文见 [mod-registry-settings-organization.md](./mod-registry-settings-organization.md)
> §12（官方插件 / 社区 Mod 边界：唯一分界 = 会不会执行代码）与 §14（单一 mod 家族与账号分层市场）。

**由此推出的两条设计后果**（不是可选的）：

1. `pluginMarketplace` 计划门**退役**。实测老 Cloud 的 `StandardSoftwareFeatureAccess`
   已经把它恒置 `true`（`packages/contracts/src/accountUsage.ts`），也就是说**行为上早已免费**，
   只剩字段还在。接替者不要把它当门重新实现；Desktop 侧的 `CloudPlanFeatureGate` 消费点应随之收口。
2. 市场的可用性判定**不查订阅、不查支付**，只查 `account.official || account.administrator`。
   这与老 Cloud 既有的 `experimentalFeatures` / `webAgentBridge` 判法**同一条接缝**，不新造轴。

---

## 三、能力清单（退役门的地基）

> 清单口径：一项能力 = 「一组对外端点 + 它读写的数据 + 它的消费者」。
> **没有消费者的能力不必迁**，但必须**点名说它没有消费者**，不能默默漏掉。

**规模**：15 个业务模块、**约 93 个端点**、3 个内部包、52 个迁移、单一 SQLite。
全部装在**一个 Bun 进程**（`apps/server`）里。

**对外地址**：`https://<host>/api` + 下表路径。Caddy 的 `handle_path /api/*` 会 strip 掉 `/api`，
所以服务内部看到的是 `/v1/...`、`/admin/...`、`/web/...`、`/health/...`。

### 3.1 模块 × 能力 × 消费者

消费者三态：**D** = Desktop，**W** = 官网（含管理后台，就在官网仓内），**CI** = 发布流水线。

| 模块 | 做什么 | 主要端点 | 消费者 |
| --- | --- | --- | --- |
| **identities** | 账号总成：密码登录/注册/重置、邮箱验证码、Google OAuth、会话签发刷新、桌面设备与离线租约 | `/v1/auth/*`、`/web/auth/*`、`/v1/account/devices*` | D（登录/刷新/登出/Google）、W（网页全套 + **设备管理页**） |
| **model-routing** | Velar 模型统一路由/计费/限流核心（2220 行 Orchestrator），五档 free/lite/balance/pro/extra | `/v1/model/{config,models,billing,chat/completions,embeddings,realtime/*}`、`/admin/velar-model-tiers` | D（PATCH config、billing、chat、realtime×2）、W（billing、admin） |
| **account-usage** | 余量快照聚合 + **Ed25519 桌面离线租约签发** | `/v1/account/runtime`、`/v1/account/usage` | D（**`/runtime` 是账号快照主路径**，带 `X-Velaros-Device-Id`）、W |
| **billing** | Dodo 收银台、webhook、客户门户、退款/取消、销售总闸 | `/web/checkout/sessions`、`/web/billing/portal`、`/webhooks/billing/{provider}`、`/admin/refunds*` 等 | W（**Desktop 零调用**，只 `openExternal` 跳官网） |
| **release-catalog** | 桌面/插件发布目录：渠道白名单、候选导入、下载代理、Ed25519 证明校验、发行说明 | `/v1/releases/{current,software,history}`、`/v1/releases/download/{id}`、`/internal/releases/candidates`、`/admin/releases*` | D（更新检查/下载）、W（下载页/历史）、CI（候选导入） |
| **plugin-distribution** | 插件分发网关（按 audience 分级），委托 release-catalog 或直连 GitHub Releases | `/v1/plugins/manifest.json`、`/v1/plugins/{id}`、`/v1/plugins/airjelly-injector/unlock`、`/v1/plugins/web-agent-bridge/access` | D（资源插件安装、AirJelly 解锁、网页 Agent 桥在线复核） |
| **administration** | 管理后台门面：账号状态/封禁、档位开关、销售开关、发额度、授权、停售、反馈处理 | `/admin/console`、`/admin/accounts/*`、`/admin/offers/{id}` 等（**45 条**） | W（管理后台） |
| **account-benefits** | 兑换码 + 邀请返利 | `/v1/account/benefits`、`/v1/account/redeem`、`/admin/redemption-codes*` | D（个人页/兑换）、W |
| **official-accounts** | 官方/内测账号：邀请码开通、月度额度续发、官方邮箱域识别 | `/v1/account/official-invitations/accept`、`/admin/official-*` | W（**Desktop 零调用**——Desktop 的官方身份只从账号快照读 `official`/`administrator`） |
| **privacy-operations** | 隐私合规：删除请求生命周期、数据拷贝审计、邮箱纠正、跨表擦除编排（读表面最广，40+ 表） | `/v1/privacy/{requests,data-copy}`、`/admin/privacy-requests/*` | W |
| **legal-notices** | 法律通知发布、受众计算、邮件送达状态机、审计 | `/v1/legal-notices/*`（6 条）、`/admin/legal-notices` | W |
| **support** | AI 客服问答（知识库 + 账单上下文 + 配额） | `/v1/support/chat` | D（支持对话框） |
| **feedback** | 用户反馈提交（含附件）+ 管理员下载 | `/v1/feedback`、`/admin/feedback/*` | D（提交）、W（管理） |
| **model-pricing** | 模型价目表缓存聚合（TTL 6h） | `/v1/model-pricing` | D（定价上下文/用量页） |
| **storage-migration-distribution** | 桌面存储 schema 迁移的 WASM 转换器分发 | `/v1/storage-migrations/resolve`、`/v1/storage-migrations/artifacts/{id}` | **无（孤儿，见 3.3）** |

### 3.2 部署形态与运维

- **进程**：Docker Compose 三容器 —— `cloud`（Bun 单进程，内部 4410）、`caddy`（**唯一对外**，
  `/api/*` 反代）、`freellm`（可选 profile）。
- **数据库**：**单一 SQLite** `/var/lib/velaros/velaros.sqlite`，
  `topology.json` 明写 `writePolicy: single-primary-only`——**多活前必须换外部托管库**。
- **后台任务**：没有独立 worker。`CloudMaintenanceLoop` 在 server 进程内 `setInterval` 15 分钟一轮：
  模型待结算对账 / 返利结算 / 官方月度额度续发 / 清 30 天前的过期会话与验证码。
- **备份**：`VACUUM INTO` 全量快照（**非增量、不加密**，靠 0600 权限）+ 附件与发布物目录，
  带 sha256 manifest 与双次自校验，保留 30 天 ∪ 至少 7 份。
- **check 链**：5 步串行 `check:format → check:boundaries → check:freellm-deploy-guard → typecheck → test`。
  `check:boundaries` 守四条依赖方向（domain 纯净 / contracts 独立 / 模块不依赖 apps / 路由不碰基础设施与第三方 SDK）。
- **外部依赖**：Dodo Payments（**唯一支付网关**）、Google OAuth（经 Cloudflare Pages relay 中继）、
  SMTP、OpenRouter、DeepSeek、OpenAI、自托管 FreeLLM、GitHub Releases API、
  Ed25519（离线租约 / 发布物验签 / 存储迁移签名）。

### 3.3 孤儿与死件（可直接不迁，但要在第二步写明"明确废弃"）

| 项 | 判定 |
| --- | --- |
| `/v1/storage-migrations/*` 整条能力 | **全生态零消费者**（六仓 grep 全空）。Desktop 里的 `StorageMigration` 是本地 SQLite 迁移，同名无关 |
| `apps/control-plane`、`apps/model-edge`、`apps/worker` | **三个空目录**，零文件零 git 历史。别被目录名骗去实现它们 |
| `GET /v1/model/models` | 零消费者。Velar 模型走 AI SDK 直连，不拉 `/models` |
| `GET /v1/model/config` | 零消费者。Desktop 只调 `PATCH`；当前档位随账号快照回来 |
| `POST /webhooks/billing/:provider` 的非 `dodo` 分支 | 服务端自身 404，纸面路由 |
| `GET /health/live` | 仓内无调用方；compose 只用 `/health/ready` |
| 表 `release_artifacts` | 死表，被 `release_catalog_artifacts` 取代但从未 DROP |

### 3.4 已经是"关着"的能力（迁的时候别当活能力做）

- **支付默认全关**：`VELAROS_PAYMENTS_ENABLED` 未设即 `false`，且 `payment_sales_controls`
  建表默认两个开关都是 0——**两层都开才能买**。
- **免费模型档：代码默认 false，但生产刻意为 `true`**。它是**免费能力**不是计费开关，
  按当前口径应保持开启——详见 §七之二，这一项最容易被误关。
- **`pluginMarketplace` 是恒开的死门**：服务端 `StandardSoftwareFeatureAccess` 与客户端默认值
  都写死 `true`，唯一消费点是插件市场面板的一个判断。接替者**只需保留字段形状，不必迁语义**。
- **Paddle / 直连支付宝微信已被物理清除**：迁移 0050/0051 把计费表的 provider CHECK 收窄到只剩 `dodo`。

### 3.5 存疑列（**第一步退役门要求清空**，现留 4 项）

| # | 存疑 | 为什么拿不准 |
| --- | --- | --- |
| 1 | `POST /v1/model/embeddings` | 代码路径存在，但未验证产品里是否真有配置把 embedding provider 选到 `velar`。要看运行期 embedding profile 默认值 |
| 2 | `/admin/*` 的**方法级**配对 | 只比对了路径字面量集合，未逐条核对 method 与参数，可能有"路径被引用但某 method 没人用"的细粒度孤儿 |
| 3 | Desktop 的官网跳转链接 | `openWebsitePage` / `openAccountPage` 是浏览器跳转不是 API 调用，但**隐式依赖**官网侧 `/web/checkout/*`、`/v1/account/devices*` 存在。不能只看 Desktop 无调用就砍 |
| 4 | `/v1/releases/current` 的双码路 | canary 走带鉴权分支、stable/beta 走公开分支，共用一个端点。接替者若拆分需注意 |

> `GET /v1/auth/google/callback` 曾进存疑列，已排除：它无代码字面量引用是因为它是**浏览器重定向落点**，
> 属 Google 登录流必需环节，不是孤儿。

---

## 四、四步退役门

**每一步都有出口判据。判据未满足，不许进下一步。** 这不是流程仪式——它是"拔早了会砖"的唯一防线。

### 第一步：清单化

把老 Cloud 的全部活能力落成上面第三节那张表。

**出口判据**：
- 表内每一项都有明确的「消费者」栏；
- **存疑列清空**——每个"拿不准有没有人用"的条目，要么找到消费者，要么被明确判定为孤儿；
- 表经用户过目认可。

> 为什么存疑列必须清空才算过门：存疑项是**最可能砖掉线上的那一类**。
> "大概没人用"和"确认没人用"之间的差距，就是一次事故。

### 第二步：逐项达平

接替者对清单里的**每一项**给出三态之一：

| 态 | 含义 | 需要的证据 |
| --- | --- | --- |
| **已达平** | 接替者实现了等价能力 | 端点路径 + 请求/响应形状对照，或一次真实调用回放 |
| **明确废弃** | 这项不再需要 | **书面理由** + 消费者已下线的证明 |
| **未开工** | 还没做 | —— |

**出口判据**：**「未开工」为零**。"明确废弃"必须带理由，不许用废弃当作没做完的遮羞布。

### 第三步：数据迁移与端点切换

1. **活数据搬迁**：席位/设备租约、账号、官方成员、用量账本等按表迁移，迁移脚本可重跑幂等。
2. **端点切换**：客户端（Desktop / 官网）指向接替者。
3. **双跑观察窗**：两个后端同时在线，老仓转为**只读**，观察窗内比对行为差异。

**出口判据**：
- 观察窗内**零回退**（没有因为接替者的缺陷把流量切回老仓）；
- 老仓已只读且无写入尝试告警；
- 席位/租约这类**会砖客户端**的能力单独复验通过。

> 这一步的顺序不可交换：**先迁数据、再切端点**。反过来会让切换窗口内产生的新数据落在老库里成为孤儿。

### 第四步：归档改名

1. 接替者改名 **`VelarOS-Cloud`**（见第五节命名判决）；
2. 老仓改名 **`VelarOS-Cloud-Legacy`**，归档为只读；
3. 文档引用一次性改指。

**出口判据**：第三步观察窗结束且无未决问题。

---

## 五、命名判决

**判决**：接替者在**切换日**改名为 `VelarOS-Cloud`；老仓同日归档为 `VelarOS-Cloud-Legacy`。

- **为什么接替者最终叫 `VelarOS-Cloud`**：这是产品面的稳定名字，文档、口头沟通、配置里到处都是它。
  让最终在产的那个后端持有这个名字，长期成本最低。
- **为什么是"切换日"而不是现在**：两个仓同时叫 `VelarOS-Cloud` 会让任何一句
  "去 Cloud 改一下"变成歧义。改名必须是**一个瞬间的事件**，不是一段过渡期。
- **过渡期间的称呼**：接替者叫 `VelarOS-Platform-API`，老仓叫 `VelarOS-Cloud`。
  本文档在改名日之后需要整体改指一次。

---

## 六、给接替者的指令（需同步给 GPT 线）

> 这一节是**写给接替者实现方**的。它不是建议，是接替条件。

### 6.1 命名与时序

- 你最终会改名为 `VelarOS-Cloud`，但**不是现在**——在第四步退役门通过之前，保持
  `VelarOS-Platform-API`。不要提前占用这个名字。
- 改名与老仓归档是**同一天的两个动作**，不许只做一半。

### 6.2 达平是逐项的，不是整体的

不要交付"我实现了账号系统"这种整体声明。按第三节清单**逐行**给三态与证据。
一行没有证据 = 这一行未达平，不管其它行做得多好。

### 6.3 不许改的对外形状

以下是 Desktop 已经在消费的形状，**接替者必须原样提供**，否则老客户端会砖：

- 账号快照的字段结构（`AccountIdentitySnapshot` 的 `official` / `administrator` 两位尤其重要
  ——它们是 entitlement 判定的唯一输入）；
- 设备席位/租约的请求与响应形状（含 409 抢占的 `details` 载荷）；
- 工件下载的鉴权模型：**Cloud 用只读凭据取上游，Desktop 只访问 Cloud 鉴权接口**
  （产物源环境变量 `VELAROS_PLUGIN_ARTIFACT_BASE` **属于 Cloud 服务端，不是 Desktop 的**；
  Desktop 视角永远只看到 `<cloud>/v1/plugins/`，由服务端重定向到上游）。

### 6.3.1 换 host 不是改一个 URL（最容易踩的一条）

Desktop 找到云端的方式**不是**读配置项，而是拉一份 **Ed25519 签名的路由清单**
（`apps/desktop/src/main/account/CloudEndpointResolver.ts`）：

- 清单从多个发布点取，带故障转移与 `dataSourceId` 一致性校验；
- 校验用的公钥**内置在 Desktop 里**，并有 `minimumRevision` 单调门；
- 清单里的 base URL 有硬约束：**必须 HTTPS**（localhost 可 http），**路径必须恰为 `/api`**，
  不许带 query / hash / 凭据；
- `VELAROS_CLOUD_URL` 只是本地与预发的 override，**不是生产切换手段**。

**后果**：切到接替者需要**发布一份新的签名路由清单**并抬 revision，而不是改个环境变量。
这条属于第三步退役门「端点切换」的实际工作量，别低估它。

### 6.4 商业模型口径

按第二节写。特别是：**不要把远程 Velar 服务实现成申请制付费服务**——它当前完全不对外开放，
只有官方成员内部使用。任何"下单 / 试用 / 申请"的通道都不该存在。

### 6.5 三个别被骗到的现场事实

1. **`apps/control-plane`、`apps/model-edge`、`apps/worker` 是空目录**（零文件、零 git 历史）。
   老仓不是微服务架构，是**单进程单体**。不要照着目录名去实现三个不存在的服务。
2. **没有独立 worker 进程**。所有后台活（对账 / 返利结算 / 官方月度额度续发 / 清理过期行）
   都在 server 进程内的 15 分钟 `setInterval` 里。
3. **单一 SQLite 且 `writePolicy: single-primary-only`**。老仓的拓扑文件明确禁止双活同步。
   接替者若要多活，**先换外部托管库**——这不是可以顺手带过的迁移。

### 6.6 mod 市场直接搬

第七节的 mod 市场模块已经在老仓以**可搬形态**落地。接替者不要重写它，**整目录抬走**：
模块内部零 `apps/` 依赖，HTTP 面是纯 `Request → 结果对象` 的 facade，
宿主侧只有一层薄注册需要重写。

---

## 七、mod 市场契约

> 这是**新增能力**，老仓在产的其它模块零改动。它先落在老仓 `modules/mod-market/`，
> 将来整目录抬进接替者。

### 7.1 与 Desktop 既有契约的关系（先读这段，别发明第二套）

Desktop 侧**已经存在**一整套 mod 安装与验签链路，市场服务是往里面**喂产物**的，不是另起炉灶：

| Desktop 侧既有件 | 位置 | 市场服务与它的关系 |
| --- | --- | --- |
| mod pack 清单 | `velaros.mod.json`（分节信封：`module` / `agent` / `ui`） | catalog 的字段是它的**投影**，不是另一套元数据 |
| Ed25519 验签器 | `apps/desktop/src/main/storage/kernel/ModSignature.ts` | 市场发的 pack 必须能过它；格式见 7.4 |
| 唯一安装器 | `apps/desktop/src/main/storage/kernel/AgentModPackStore.ts` | 市场只管下载，落盘全交它（版本化寻址 / 回滚窗 / 两段式卸载） |
| 市场客户端 | `apps/desktop/src/main/kernel/ModMarketClient.ts` | **现有的是裸 md 单文件通道**，本服务是它注释里预告的「带签名整包」第二通道 |
| 付费资格字段 | manifest 的 `entitlements`（Platform `packages/agent/src/protocol/mods.ts`） | entitlement 判定的**唯一输入字段**，注释原文即「核验住在 Cloud + 市场」 |
| 工件源先例 | `scripts/build/packagePluginArtifacts.mjs` | 沿用它的鉴权模型：Cloud 取上游，Desktop 只打 Cloud |

**两处必须知道的既有事实**：

1. **签名密钥已经存在且已对齐**。老仓无需生成新密钥：Desktop 内置可信公钥
   `velaros-mod-signing-v1` 与 `scripts/tools/.invite-signing-key.pem` 派生的公钥**逐字节相同**
   （已实测），签名脚本 `scripts/tools/signMod.mjs` 也已与验签器同算法。
   私钥已被 `.gitignore` 排除、**未入库**，保持如此。
2. **现有裸 md 市场用的字段名是 `name` 不是 `displayName`**，且无 `publisher`。
   新 catalog 采用 manifest 的原生命名（`displayName` / `publisher` / `entitlements` / `trust`），
   因为 pack 分发的权威是 `velaros.mod.json` 自己。两套命名的收敛在裸 md 通道退役时做，
   **不要为了对称先改在产的那条**。

### 7.2 端点形状

统一前缀 `/v1/mod-market`。鉴权沿用老仓既有模式（`Bearer` access token → `actor.accountId`）。

#### ① catalog

```
GET /v1/mod-market/catalog
Authorization: Bearer <accessToken>      # 可选：匿名只见公开档
→ 200 { generatedAt: string, entries: ModMarketCatalogEntry[] }
```

```ts
interface ModMarketCatalogEntry {
  id: string                  // = velaros.mod.json 的 module.id / agent.id
  version: string             // semver 三段式
  displayName: string
  description: string
  publisher: string
  trust: 'marketplace-signed' // v1 只发签名档
  requiredEntitlement: string | null   // null = 公开档；'velaros.official' = 官方成员档
  available: boolean          // 当前账号能否下载（= entitlement 判定结果）
  artifact: {
    url: string               // 指向下面②，不是外部直链
    format: 'tar.gz'
    sizeBytes: number
    sha256: string            // 压缩包摘要（传输完整性，与签名无关）
  }
  signature: {
    keyId: string             // 'velaros-mod-signing-v1'
    artifactDigest: string    // Desktop computeModArtifactDigest 的期望值
  }
}
```

> **catalog 里的 `signature` 是预告，不是信任源。**
> 真正的信任链永远是「pack 内 `velaros.mod.sig.json` + Desktop 内置公钥闭集」。
> catalog 即使被完全篡改，Desktop 验签照样拒装。把它放进 catalog 只是让客户端在下载前
> 就能知道该期待什么摘要——**任何"catalog 说签名没问题所以放行"的实现都是错的**。

#### ② 工件下载

```
GET /v1/mod-market/artifacts/:id/:version
Authorization: Bearer <accessToken>
→ 200  工件字节流（tar.gz）
→ 403  entitlement 不足
→ 404  未上架 / 已下架
```

沿用 plugin-distribution 先例：**Cloud 用只读凭据取上游（私有 Release），Desktop 只打 Cloud**。
Desktop 不持有上游凭据，也不读产物源环境变量。

#### ③ entitlement 判定

```
GET /v1/mod-market/entitlements
Authorization: Bearer <accessToken>
→ 200 { tier: 'public' | 'official', entitlements: string[] }
```

判定规则（v1，两级）：

| 账号状态 | tier | 可见/可下 |
| --- | --- | --- |
| 匿名 / 普通账号 | `public` | 仅 `requiredEntitlement === null` 的条目 |
| `official` 或 `administrator` | `official` | 全部 |

与 manifest 的映射：pack 的 `entitlements` 数组里含 `velaros.official` → 官方成员档；
数组缺席或为空 → 公开档。**不新增字段**，用 Desktop 早已预留的那个。

### 7.3 上架数据：清单驱动，**不建数据表**

上架记录住在产物源上的一份 `mods-manifest.json`，**零数据表、零迁移**：

```jsonc
{
  "mods": {
    "velaros.example": {
      "version": "1.0.0",
      "displayName": "示例 Mod",
      "description": "……",
      "publisher": "VelarOS",
      "entitlements": ["velaros.official"],   // 缺席/空 = 公开档
      "artifact": { "file": "example-1.0.0.tar.gz", "sha256": "<hex>", "size": 1024 },
      "signature": { "keyId": "velaros-mod-signing-v1", "artifactDigest": "<base64url>" }
    }
  }
}
```

**为什么不建表**（这是实现期的一处设计修正，理由记在这里以免将来有人"补回"）：
同一件事——工件分发 + audience 分档——老仓**已有既定模式**，即 `PluginDistributionService`
的「产物源 manifest + audience」。为 mod 市场再建一张表，就是为对称造第二套机制。
额外收益有三条：对在产库零风险（连迁移都不需要加）、抬进接替者时没有 schema 尾巴、
上架动作与插件保持同一套心智（传产物 + 更清单）。

产物源由环境变量 `VELAROS_MOD_MARKET_ARTIFACT_BASE` 指定，**刻意不回落**到插件产物源
——签名整包与插件运行时产物是两批东西，默默指过去只会在清单缺席时给出含义不明的故障。
**没配 = 市场没开**（端点回 `NOT_CONFIGURED`），而不是"市场坏了"。

### 7.4 签名格式（与 Desktop 逐字段对齐）

**这一节是照着 Desktop 验签器读出来的，不是设计出来的。改任何一个字段都会导致验签失败。**

签名 sidecar 文件名 **`velaros.mod.sig.json`**，与 `velaros.mod.json` 同级，**自身不计入产物摘要**。

```jsonc
{
  "payload": {
    "modId": "<= manifest module.id>",
    "version": "<= manifest module.version>",
    "artifactDigest": "<见下>"
  },
  "attestation": {
    "algorithm": "ed25519",
    "keyId": "velaros-mod-signing-v1",
    "publicKeySpki": "<SPKI DER 的 base64>",   // 注意：base64，不是 base64url
    "signature": "<base64url，64 字节>"
  }
}
```

**产物摘要 `artifactDigest` 的算法**：

1. 取 pack 目录下**除签名 sidecar 外**的每个文件；
2. 相对路径用 POSIX 分隔符（`/`），按路径字典序排序；
3. 每个文件编码成一行 `` `<相对路径>\n<sha256(文件字节) 的 base64url>` ``；
4. 用 `\n` 把所有行拼接，对拼接串取 `sha256`，输出 **base64url**。

**被签名的字节** = 载荷 `{modId, version, artifactDigest}` 的**规范化 JSON**
（键排序、剔除 `undefined`、递归），UTF-8 编码。Ed25519 单发签名。

**三条会咬人的细节**：

- **`keyId` 与 `publicKeySpki` 必须同时命中**内置闭集里的同一条目。只对一个不算数
  ——验签器是双字段匹配。
- **路径里不许出现控制字符**。摘要编码用裸 `\n` 同时充当两种分隔，含换行的文件名可以让
  两个内容不同的产物算出同一摘要（签名可转移漏洞）。验签器对此**直接拒绝**。
- **载荷绑定三元组**（modId / version / artifactDigest）。签名不能跨包搬、不能降版本重放。

签发工具：沿用 Desktop 的 `scripts/tools/signMod.mjs`（同算法、同默认 keyId），
或建同形态脚本。**私钥永不入库**（现私钥在 `scripts/tools/.invite-signing-key.pem`，
已被 `.gitignore` 排除，实测未入库）。

#### 对齐性已机械验证（不是声明）

2026-08-07 实测，三条证据：

1. **公钥同源**：`.invite-signing-key.pem` 派生的 SPKI base64 与 Desktop 内置可信公钥
   `velaros-mod-signing-v1` **逐字节相同**。后端签出的名 Desktop 现在就认，
   **不需要改 Desktop 的公钥闭集**。
2. **签→验闭环**：用 `signMod.mjs` 真实签一个探针 pack，再喂给 Desktop 真实验签器
   `verifyModSignature`，判定 `{ ok: true, keyId: "velaros-mod-signing-v1" }`，
   两侧算出的 `artifactDigest` 逐字符一致。
3. **篡改可捕获**：改动 pack 内一个文件的一个字节后，验签器立刻判
   「产物在签名后被改动」。

> 也就是说：本章程 7.4 的字段表不是照着文档抄的，是照着**能跑通的实物**写的。
> 接替者改动这一节任何字段前，请先复现这三条。

### 7.5 可搬形态

模块落在老仓 `modules/mod-market/`，按老仓既有分层（`domain` / `ports` / `application` / `adapters`），
并额外遵守两条**为搬迁而设**的约束：

- 模块内**零 `apps/` 依赖**（老仓 `check:boundaries` 的 `module-direction` 规则本就机械拦截）；
- HTTP 面做成模块内的 **facade**：吃 `Request`、吐**纯结果对象**（`{status, body}`），
  不吐 `Response`。CORS 与 requestId 是宿主的约定，留在宿主侧的薄注册层。

于是抬进接替者时，`modules/mod-market/` **整目录直接搬**，只需重写宿主侧那一层薄注册。

### 7.6 落地状态（老仓 `VelarOS-Cloud`）

已落地，老仓 `bun run check` 全链绿（format / boundaries / freellm guard / typecheck / 359 tests）。

| 落点 | 性质 |
| --- | --- |
| `modules/mod-market/src/ModMarketService.ts` | 新增。catalog / entitlement / 工件转发 |
| `modules/mod-market/src/ModMarketHttpFacade.ts` | 新增。可搬 HTTP 面（吐结果对象，不吐 `Response`） |
| `modules/mod-market/src/index.ts` | 新增。门面 |
| `tests/mod-market/modMarketService.test.ts` | 新增。9 例，钉住 fail-closed 行为 |
| `apps/server/src/http/routes/modMarketRoutes.ts` | 新增。宿主薄注册（**抬走时只重写这一份**） |
| `apps/server/src/http/createServerHandler.ts` | 增量：路由表追加一项（放最后，独立前缀，零截胡） |
| `apps/server/src/http/serverHttpSupport.ts` | 增量：依赖表加一个可选字段 |
| `apps/server/src/composition/createServerComposition.ts` | 增量：装配（未配产物源则整个不装） |
| `apps/server/src/main.ts` | 增量：读 `VELAROS_MOD_MARKET_ARTIFACT_BASE` |
| `tsconfig.json` | 增量：模块路径映射一行 |

**既有模块行为零改动，migrations 零新增。**

被测试钉住的行为（都是刻意选择，不是实现细节）：

- 未知的 entitlement id **按更严处理**——把没见过的资格要求当成"无要求"，
  等于任何拼错的 id 都会让受限 mod 对所有人开放；
- 受限条目**照列但标 `available:false`**——依 §14「界面不许说谎」，
  用户该看见"存在但需授权"，而不是一个凭空变短的列表。可见 ≠ 可下，下载仍硬 403；
- 清单里格式坏掉的条目**跳过而不是整体报错**——一个坏条目不该让市场瘫掉，
  但它也绝不能带着残缺信息上架；
- 版本不匹配与非法 id **同样回 404**，不因错误信息差异泄漏存在性。

---

## 七之二、上线时要核对的生产配置项

> **为什么单列一节**：仓内默认值只管新部署与新环境；**跑着的生产实例读的是它自己那份 env**，
> 改仓库不会改它。我们当前**没有 SSH 通道**去改生产配置，所以这些项只能在有通道时逐条核对。
> 「仓里是关的」**不等于**「线上是关的」。

产品口径：**完全免费的闭园项目**——计费全部休眠、推荐奖励下掉。据此，上线/接管时逐项核对：

| 配置项 | 应有状态 | 仓内默认 | 说明 |
| --- | --- | --- | --- |
| `VELAROS_PAYMENTS_ENABLED` | `false` | ✅ 已关（未设即 false） | 支付总闸。`.env.production` 也是 `false` |
| `payment_sales_controls.software_purchases_enabled` | `0` | ✅ 已关 | **数据库行**，不是 env。建表 DEFAULT 0 且 seed 行为 0 |
| `payment_sales_controls.api_top_ups_enabled` | `0` | ✅ 已关 | 同上。**两个开关都要查**，且改它要走管理后台不是改配置 |
| `VELAROS_REFERRAL_REWARDS_ENABLED` | `false` | ✅ 已关（本次新增，未设即 false） | 推荐奖励发放。休眠不是删除 |
| `VELAR_FREE_ENABLED` | **`true`（刻意保持开）** | 代码默认 false，`.env.production` 为 `true` | ⚠️ 见下方说明，**不要顺手关掉** |

### 关于 `VELAR_FREE_ENABLED`：它不是计费开关

这一项管的是**免费模型档**（自托管 FreeLLM 给用户提供免费模型），属于**免费能力**，
不属于计费。在"完全免费"的产品里把它关掉等于收回一项免费能力，方向正相反。

它容易被误关，因为两件事叠在一起：**代码默认是 `false`**（`VELAR_FREE_ENABLED === "true"`），
而 `.env.production` 里**刻意写成 `true`**。看代码会以为"默认关所以应该关"，
看线上会以为"开着是漏网的"——两边都会得出错误结论。

**判据一句话**：关掉计费，不要关掉免费。

### 数据库里的状态，改配置改不到

`payment_sales_controls` 是**表里的一行**，不是环境变量。即使把所有 env 都设对，
这两位仍然可能是开的（历史上被管理后台打开过就会留在那）。接管时**必须直接查库**：

```sql
SELECT software_purchases_enabled, api_top_ups_enabled FROM payment_sales_controls;
-- 期望：0 | 0
```

### 顺带记一笔既有问题（非本次引入）

`.env.production` 是**入库文件**，里面含有可用的 Dodo Payments API key
（`DODO_PAYMENTS_ENVIRONMENT=test_mode`，属测试通道，不是生产资金通道）。
迁去接替者时不要照搬这个做法——**凭据不该进版本库**，接替者应改用部署期注入。

---

## 八、纪律（对在老仓动手的人）

- 老 Cloud 是**在产服务**：新增模块纯增量，**不动既有模块的行为**；
- **migrations 只加不改**——已跑过的迁移文件是历史事实；
- 拿不准某能力有没有消费者，**进存疑列**，不猜；
- 老 Cloud **只能平替后退**。任何"先拔掉再补"的顺序都是错的。
