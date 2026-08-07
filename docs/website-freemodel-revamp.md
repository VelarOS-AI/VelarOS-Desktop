# 官网免费商业模型改版 · 逐页清单与执行记录

> 状态：**活文档**。记录 2026-08-07 对 sibling 仓 `../VelarOS-Website` 的商业模型改版：权威口径、
> 逐页处置、实际改了什么、以及**必须由用户拍板才能动的敏感项**。
> 权威口径 = [mod-registry-settings-organization.md](./mod-registry-settings-organization.md) 第十四节
> 及其当日「口径刷新」注记；语气与视觉 = [brand.md](./brand.md)；对外表达边界 = [product.md](./product.md)；
> Workbench 说法边界 = [workbench-product-architecture.md](./workbench-product-architecture.md)。
> 本文取代 [free-model-website-checklist.md](./free-model-website-checklist.md) 的商业口径部分——那份是
> 2026-07-23 依 kernel-contract §13 写的**盲写清单**（写它时没有看过官网真实页面），其「收费面 = 云端服务
> + 付费插件」已被 §14 推翻。

## 一、口径（闭园终版，2026-08-07 当日第二次拍板）

> **终版覆盖了当日更早的「免费 + 远程服务暂未开放」口径。** 更早那版仍允许官网出现
> 「远程 Velar 服务·暂未对外开放」这类陈述；**终版不允许**。下面第 3 条即为覆盖点，
> 第二节表格中标「闭园终版」的行是按终版重做的处置。

1. **官网只宣传产品 + 完全本地免费开放，零付费叙事——本项目按闭园处理。**
2. **软件完全免费**：Desktop、Workbench、Kernel 都免费下载免费使用。公开页面不得出现订阅、买断、
   授权费、席位费、试用期、到期日这类把软件本体商品化的表述。
3. **删除一切远程 Velar 服务 / 托管模型 / Credits 的对外提及**——连「暂未开放」「敬请期待」都不许
   出现。定价页的模型与远程服务分区整块移除；页面保留为纯免费声明，导航与页脚标题改「免费开放」。
4. **对外两个产品**：Desktop（主打）+ Workbench（次要），版面以 Desktop 为主。Workbench 只用
   workbench-product-architecture.md 与 product.md 里站得住的说法，**不发明能力承诺**，
   **不承诺下载入口**（独立签名与发行流水线尚未建立）。
5. **mod 分发统一走 mod 市场，不再区分官方/社区**，可用性只按账号 entitlement；签名态是安全事实可展示。
6. **法务页只摘链接，不改内容，不删路由**；**推荐奖励与计费管线一律休眠不删**（详见 §2.6）。

## 二、逐页清单

处置分三类：**改写**（本批已改）/ **下线**（入口移除、代码休眠保留）/ **保留**（不动或仅顺文案）。

### 2.1 售卖与定价面

| 页 / 文件 | 现状 | 处置 |
|---|---|---|
| `src/pages/PricingPage.tsx` | 三档方案卡（月/年/永久）+ 活动价横幅 + Credits 套餐 + 直连 Dodo 结账 | **改写（整页重写）· 闭园终版**。改为：软件免费声明 → 两款产品（Desktop 主 / Workbench 次，都免费）→ 能力四卡 → mod 市场脚注。**模型与远程服务分区整块删除**（含中间版一度写过的「远程 Velar 服务·暂未开放」卡与「已购买用户在账户中管理」提示）。路由保留 `/pricing`，导航与页脚标题改「免费开放 / Free & open」，页面 kicker 与 document title 同步 |
| `src/pages/AccountPage.tsx` 软件使用权面板 | 「尚未购买」+「选择方案 / 选择正式方案」跳 `/pricing` | **改写**。状态文案 `尚未购买 → 免费使用`；删除两个购买跳转；补「软件完全免费，本页没有需要购买的内容」；已有付费用户保留「账单与收据」入口 |
| `src/pages/AccountPage.tsx` Velar Credits 区 | 三张套餐卡 + 「购买额度」按钮 → 直连 Dodo 结账 | **闭园终版：整块休眠不渲染**。套餐卡与 `buyCreditPack` 已删；整个 `#model-billing` section 由 `SHOW_REMOTE_SERVICE_BILLING = false` 关掉，**JSX 与取数逻辑原样保留**，改回 `true` 即复原。余额与收据仍可经「软件使用权」卡片的账单入口到 `/account/subscription` |
| `src/pages/AccountPage.tsx` 邀请奖励区 | 「注册奖励 N 天，首次购买再奖励 M 天」+ 复制邀请链接 | **闭园终版：休眠不删**。由 `SHOW_REFERRAL_REWARDS = false` 摘除渲染入口，组件与 `accountBenefits()` 取数原样保留（奖励规则含「首次购买」，闭园期不成立） |
| `src/pages/SubscriptionPage.tsx` | 订阅状态 + Dodo billing portal + 无方案时「选择方案」跳 `/pricing` | **保留功能 + 改写文案**。billing portal、取消、发票路径**一行未动**；只删掉「选择方案」购买入口，页头改为「软件已免费，本页为此前购买过的用户保留」 |
| `src/pages/AuthPage.tsx` | 注册页副标题按 Cloud 活动期渲染「注册后可免费使用至 2027 春节；随后三个月优惠价」 | **改写**。改为「软件完全免费，账户只用于下载、设备管理与账号相关能力」；活动期读取逻辑（`usePublicOfferCatalog` + `formatCampaignDate`）整段删除 |

### 2.2 首页与产品叙事

| 页 / 文件 | 现状 | 处置 |
|---|---|---|
| `src/components/home/HeroSection.tsx` | 次级 CTA「查看价格 / View pricing」 | **改写**。改为「完全免费，为什么 / Free — here's why」。下载控件与版本通道逻辑不动 |
| `src/components/home/ModelsSection.tsx` | 「或在需要时选择 Velar Credits 托管路径」；列表项「本地模型或托管额度」 | **改写**。删除 Credits 托管承诺，改为自带密钥 / 本地模型两条，并点明软件免费且 Velar 不收模型费；尾链改「模型费用怎么算」 |
| `src/components/home/ProductStory.tsx` 项目工作区卡 | 「需要完整项目窗口时，**直接进入 Workbench**」——Workbench 被写成 Desktop 内部页面 | **改写**。改为「聊天页保留轻量项目侧栏；需要完整 IDE 时，VelarOS Workbench 是与 Desktop 并列的第一方产品，共享同一套内核」。依据 workbench-product-architecture.md：硬切已完成，且跨应用唤起属「下一阶段」，现在不能承诺 |
| `src/components/home/HomeFinalCta.tsx` | 「下载 VelarOS」 | **改写**。改为「免费下载 VelarOS」 |
| `src/components/home/{Vision,Kernel,Route,DesktopLede}Section.tsx` | 愿景 / 内核 / 三段航线 / 验证叙事，无商业表述 | **保留**（与 brand.md 一致，未触碰） |

### 2.3 设备管理与桥授权（明确不动功能）

| 页 / 文件 | 现状 | 处置 |
|---|---|---|
| `src/pages/DevicesPage.tsx` | 设备列表、名额计数、移除设备；无购买文案 | **保留 + 顺文案一处**：徽章「持有离线**授权**」→「持有离线**登录名额**」（「授权」易读成付费许可证）。名额计数、移除流程、确认弹窗全部不动 |
| `src/pages/AdminPage.tsx` 网页 Agent 桥授权区 | 管理员按账号授予/撤销桥授权（带有效期），普通用户无自助入口 | **保留 + 顺文案一处**：「未授权，已安装**插件**也无法配对或执行」→「已安装的 **mod**」（§14 术语统一）。授权、撤销、有效期逻辑一行未动 |
| `src/pages/AdminPage.tsx` 其余（套餐 / 交易 / 退款 / 销售开关 / 法律通知） | 内部管理台，4690 行 | **保留，整体未动**。它是运营既有订单与退款的唯一入口，免费化不得削弱 |

### 2.4 法务与合规（**闭园终版：只摘链接，正文一字不改，路由保留**）

> 终版处置：`/terms`、`/privacy`、`/refund-policy` 从 `SiteFooter` 与站内推广入口**摘除链接**，
> **三条路由保留可直达**，页面正文一字未改——老用户的合同文本不能消失。
> **Dodo Payments 域名审核口径随闭园失效**，官网仓 AGENTS.md 里「四页必须从页脚公开可达」已作废。
> 唯一刻意保留的法务链接：`AuthPage` 注册表单的服务条款/隐私政策告知（让用户同意一份打不开的
> 文本比隐藏链接更糟）；其中「购买适用退款政策」一句已删。下表「处置」列描述的是**正文内容**。

| 页 / 文件 | 现状 | 处置 |
|---|---|---|
| `src/pages/TermsPage.tsx` | §2 软件授权与托管额度分开计费；§4「每个有效方案与试用都含相同功能集，包括 Workbench 与公开插件市场」；§5 定价/续订/取消 | **不动（决策点 A）**。它是既有付费用户的合同文本 |
| `src/pages/RefundPolicyPage.tsx` | 覆盖月/年/买断授权与 Credits 包的退款规则、14 天首购保障 | **不动（决策点 A）**。直接约束退款权利 |
| `src/pages/PrivacyPage.tsx` | 交易数据、Dodo 作为 MoR、权益数据含「买断」 | **不动（决策点 A）** |
| `src/components/legal/LegalNoticeCenter.tsx`、`src/lib/legalNotices.ts` | 法律通知版本发布与确认机制 | **保留**，与商业模型无关 |

### 2.5 结账管线（已休眠，未删除）

| 文件 | 处置 |
|---|---|
| `src/lib/billing/hostedCheckout.ts`、`client.createCheckout`、`usePublicOfferCatalog.ts`、`usePublicPaymentCapabilities.ts`、`src/app/creditPacks.ts` | **下线但保留**。改版后全站**零调用方**（已 grep 确认），Vite 会摇掉，不进产物。刻意不删：恢复售卖是用户可能反悔的决策，删了不好复原。见决策点 B |

## 三、需要用户拍板的决策点

- **A · 法务四页是否同步改成免费口径**（Terms / Refund / Privacy，以及 Pricing 页的 Dodo 声明）。
  它们仍在描述既有付费订单的权利义务，改写等于变更已付费用户的合同条款，属任务红线，本批一律未动。
  拍板时要一并决定：是否需要走 `LegalNoticeCenter` 的版本发布 + 用户确认流程。
- **B · Dodo 结账管线是彻底删除还是长期休眠**。当前是休眠（零调用方）。彻底删除还牵动 Cloud 侧
  offer 目录与 `/health/capabilities` 两个销售开关是否一并退役。
- **C · Cloud 侧是否把 `softwarePurchases` / `apiTopUps` 两个能力开关直接关死**。官网现在不再读它们，
  但 Cloud 仍可能对其它客户端开放结账；口径要一致就得在 Cloud 侧也关。
- **D · 推荐奖励文案**（`AccountPage.tsx`「注册奖励 N 天，**首次购买**再奖励 M 天」）。天数由 Cloud 下发，
  没有购买就永远拿不到第二段奖励——这是运营规则问题，不是文案问题，需要 Cloud 侧先定。
- **E · Desktop 仓自身文档漂移**：[brand.md](./brand.md) 第 86、116 行与 [product.md](./product.md)
  第 141-144、166-171 行仍写着「收费面 = 可选云端服务 + 特殊付费插件」，与 §14 刷新后的口径
  （唯一收费物 = 暂未开放的远程 API；付费插件只是未来可能项）冲突。**官网已按新口径落地，两份品牌
  文档尚未同步**，需要拍板后统一修实。
- **F · Workbench 何时给下载入口**。现在官网只写「独立发行准备中」；等独立签名/公证/发布流水线建好，
  再决定是走 Cloud release catalog 还是独立通道。

## 四、执行约束（下一个接手的人必读）

- **已付费用户零回溯**：订阅管理、billing portal、收据、退款必须始终可达。`/account/subscription`
  保留完整功能，入口由账户页「软件使用权」卡片按 `accessKind` 给出（只有真买过的账号才看得到）。
- **法务页：摘链接、留路由、正文不动。**（Dodo 域名审核要求随闭园失效，旧约束已作废。）
- **零付费叙事**：远程 Velar 服务 / 托管模型 / Credits **一个字都不许出现在对外文案里**，
  连「暂未开放」「敬请期待」都不行；更不许有申请、候补、预约、联系开通类入口。
- **休眠件不许删**：`SHOW_REMOTE_SERVICE_BILLING` / `SHOW_REFERRAL_REWARDS` 两个开关关掉的代码，
  加上 `hostedCheckout` / `createCheckout` / 两个 offer hooks / `creditPacks`，全站已无调用方，
  **不要因为「看起来是死代码」就删**；恢复商业化时按开关逐项复原，不需要重写。
- **Workbench 说法只许引用**两份源文档；拿不准就少写。
- 官网仓 `AGENTS.md` 已追加「免费商业模型改版」一节，与本文同源；它更早的定价、Credits 阶梯、
  活动价条目均已作废，冲突时以新节为准。

## 五、本批验证

- `npm run check`（typecheck + 公共配置审计 + Pages Function 编译 + CN/EN 双市场生产构建 + 产物配置核对）。
- 未提交、未部署（按任务要求）。
