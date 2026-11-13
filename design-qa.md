# 人才中心设计核对

## 2026-11-13 实际窗口尺寸校准

- source visual truth path: `docs/design/talent-center-size-reference.png`，为用户反馈截图裁出的页面内容区；该截图是“尺寸过大”的问题证据，不是新的字号复刻目标。
- implementation screenshot path: `docs/design/talent-center-compact.png`。
- viewport: 975 × 780 CSS px，deviceScaleFactor = 1；对应带侧栏应用的实际内容宽度。
- source / implementation pixels: 均为 975 × 780；原截图去除 Windows 标题栏和应用侧栏，并裁掉底部 3px 边框，无缩放。
- state: 我的成员；一个程墨，项目统筹，使用系统简历完整说明与同款本地头像。
- full-view comparison evidence: [尺寸调整前后](docs/design/talent-center-size-comparison.png)。两侧均为完整页面内容区，1950 × 780 的并排图可直接读清字号、头像和布局，无需额外放大裁切。
- 主题差异：问题截图使用用户配置的蓝色，隔离截图使用默认靛蓝色。本轮没有改动主题种子；此对照只判断尺寸、布局和内容密度，不据此宣称颜色逐像素一致。
- [实际尺寸记录](docs/design/talent-center-compact-layout.json)：正文 14px / 24px 行高，姓名 24px，档案头像 64px；输入框 36px、切换容器 38px；列表宽 231.75px，右侧正文可用宽 647.25px。
- [P1 已关闭] 原实现直接沿用生成图的展示字号，在有侧栏的窗口中显著偏大。当前统一收紧字号、头像、行高和间距，布局比例按实际内容区域计算，不再用窗口宽度推断列表宽度。
- 保留原生成稿的切换、搜索、列表与档案结构；旧稿仅作为结构与配色参考，不再作为字号和密度的验收标准。
- 本轮成员招募、切换、搜索、头像稳定性与窄屏回归通过。首次冷启动在依赖预构建期间超时，逐文件定向复查通过，没有增加超时或内存限额。
- 本轮提交前 `bun run format` 与 `bun run check -- --scope source` 通过，包含代码规范、分区类型检查与架构门禁。

## 2026-11-12 初版图稿核对（历史）

- source visual truth path: `docs/design/talent-center-reference.png`
- implementation screenshot path: `docs/design/talent-center-implementation.png`
- viewport: 1487 × 1058 CSS px，deviceScaleFactor = 1。
- source / implementation pixels: 均为 1487 × 1058，无缩放。
- state: 我的成员；程墨、许诺、林澈三个示例人员，选中程墨。
- full-view comparison evidence: [最终并排对照](docs/design/talent-center-comparison.png)。
- focused region evidence: [头部对照](docs/design/talent-center-header-comparison.png)、[档案对照](docs/design/talent-center-profile-comparison.png)。

## Findings 与比较历史

- [P2] 正文、成员姓名和区块标题偏小，中文字体与定稿的无衬线风格不同，信息密度和换行节奏偏离定稿。优先显式使用微软雅黑，调整字号与行高。
- [P2] 选中行出现完整轮廓边框，定稿仅有左侧色条与浅色底。将选中边框颜色限定为左侧。
- [P2] 工作方式中的项目符号缺失，正文段落间距偏紧。补齐列表标记，调整档案分隔线与正文间距。
- 初版搜索框保留测试输入焦点；最终截图已回到无焦点状态，与源图保持一致。
- 初版证据：[完整截图](docs/design/talent-center-initial.png)、[并排比较](docs/design/talent-center-comparison-initial.png)、[档案区域](docs/design/talent-center-profile-initial.png)。
- 修复后先复核字体、选中条和列表标记，再调整正文、姓名与头像大小及档案内边距。最终同尺寸比较确认上述 P2 均关闭，没有遗留 P0/P1/P2。

## Required Fidelity Surfaces

- Fonts / typography：头部、区块标题、姓名、专业和正文使用明确的层级；正文保留正常换行与列表标记。通过 CDP 取得的[实际字体记录](docs/design/talent-center-fonts.json)确认本机中文使用 Microsoft YaHei Bold，非字体名称猜测。其余平台沿用苹方及系统无衬线回退。
- Spacing / layout rhythm：初版按生成稿核对，随后依据用户真实窗口反馈改为正文 14px、姓名 24px、档案头像 64px，列表占可用宽度约 25% 且有上下限。响应式判断使用页面容器宽度，侧栏占用空间被正确计入；左右区域独立滚动，窄窗口改为纵向排列。
- Colors / tokens：使用现有 `primary`、`border`、`muted` 等产品令牌，主色与定稿一致。
- Image quality：六张本地插画以 512 × 512 WebP 保存，总计 137,680 字节；圆形裁切没有白边或变形。同一人员在列表、档案与聊天选择器使用同一图，浏览器用例核对了头像 URL 一致且切换后不变。
- Copy / content：招募、成员与人才库入口均保留，未加入标签、说明横幅或虚构统计。

## 交互与响应式验证

- 成员：招募、个性化创建、失败重试、自动选中新成员、鼠标选人、搜索条件保留和稳定头像通过。
- 人才库：分类、搜索、键盘选择、只读档案、刷新不卸载列表、滚动与选择保留、账号切换及迟到回执隔离通过。
- 390 × 844 CSS px 窄屏没有水平溢出，内容可纵向滚动；[窄屏截图](docs/design/talent-center-mobile.png)。
- [人才库实际页面](docs/design/talent-library-implementation.png)沿用相同头部与列表/详情结构，分类是现有功能；该状态没有额外生成独立源图，不宣称逐像素复刻。
- 检查了浏览器 `pageerror` 与未处理拒绝，均为空。测试中的创建失败由用例主动注入，用于验证保留表单并重试。

## Follow-up Polish

- [P3] 生成图没有原始字体文件，系统雅黑/苹方的个别字形、字重和字距与源图略有差异。
- [P3] 人物图为按定稿风格分别生成的真实资产，发型、衣物和肩部裁切与示意图存在细微差别；风格与构图一致。
- [P3] 招募按钮与部分控制项按现有产品 token 取整，存在少量像素差，不影响主要区域比例或交互。

## 代码验证

- `bun run format`：通过。
- `bun run check -- --scope source`：通过，含架构、样式、文案、lint 与四个顺序类型分区。
- 成员招募浏览器用例、人才库两个浏览器用例和侧栏回归：共四项通过。首次并行冷启动超时后改为逐文件定向复查，没有放宽超时或内存限制。

## 头像资产与生成提示

使用内置 Image Gen；输入为本次组合稿中的人物图。公共提示：虚构成年专业人士，柔和编辑插画，自然比例，头肩构图，正方形画面，面部居中并留出圆形裁切空间，低饱和靛蓝/米白/灰色，不含文字、边框、标志和水印。源生成图保留在 Codex 生成目录，交付资产经等比缩小和 WebP 编码，无外部图片网络依赖。

| 资产 | 追加人物提示 |
| --- | --- |
| [portrait-01.webp](src/renderer/src/assets/people/avatars/portrait-01.webp) | 东亚成年男性，黑色短发，深蓝圆领上衣，浅灰紫背景，温和微笑 |
| [portrait-02.webp](src/renderer/src/assets/people/avatars/portrait-02.webp) | 东亚成年女性，深色齐肩发，米白衬衫，暖灰背景，平静亲切 |
| [portrait-03.webp](src/renderer/src/assets/people/avatars/portrait-03.webp) | 东亚成年男性，蓬松短发，细圆框眼镜，灰色上衣，冷灰背景 |
| [portrait-04.webp](src/renderer/src/assets/people/avatars/portrait-04.webp) | 东亚成年女性，整齐短波波头，深蓝上衣，浅灰紫背景，自信沉静 |
| [portrait-05.webp](src/renderer/src/assets/people/avatars/portrait-05.webp) | 东亚中年男性，微卷灰黑短发，橄榄灰开衫与米白内搭，暖灰背景 |
| [portrait-06.webp](src/renderer/src/assets/people/avatars/portrait-06.webp) | 东亚成年女性，深色头发松束，细圆框眼镜，灰蓝上衣，冷灰背景 |

分配只使用人员稳定 ID，与姓名、职业、性别或其他推断无关；不存在头像上传、远程头像服务或第二份持久化选择状态。

final result: passed
