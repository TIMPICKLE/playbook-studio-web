**简体中文** · [English](README.en.md)

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/playbook-studio-logo-dark-transparent.svg">
  <img src="docs/assets/brand/playbook-studio-logo-light.svg" alt="Playbook Studio" width="420">
</picture>

# Playbook Studio

一套给美式橄榄球队用的战术板。教练画路线、定格讲解，球员打开手机就能反复练自己的那一段。

[视频教程](#视频教程) · [观看宣传片](#宣传片) · [在线体验版本](https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html) · [体验账号](#在线体验) · [使用指南](docs/USER_GUIDE.md) · [部署手册](docs/AGENT_DEPLOYMENT.md)

</div>

## 视频教程

**点一张卡，按你的角色跟练。** 教练从画路线开始，球员直接看手机回放，领队从首发名单开始。

<p align="center">
  <a href="https://timpickle.github.io/playbook-studio-web/learn/?lesson=editor&amp;track=coach"><img width="32%" src="docs/assets/learn/coach-zh.svg" alt="教练，画路线与定格讲解"></a>
  <a href="https://timpickle.github.io/playbook-studio-web/learn/?lesson=player&amp;track=player"><img width="32%" src="docs/assets/learn/player-zh.svg" alt="球员，选位置与半速练习"></a>
  <a href="https://timpickle.github.io/playbook-studio-web/learn/?lesson=roster&amp;track=team"><img width="32%" src="docs/assets/learn/team-zh.svg" alt="领队，排首发与管理战术本"></a>
</p>

**20 节 · 162 步 · 约 18 分钟**　展开分组，点模块名看操作视频。点步骤跳到对应画面，还可以循环这一步、复制链接给队友，或在本机标记已练。

<details open>
<summary><strong>01　画第一套战术</strong>　画线 · 时序 · 腰旗 · 手机</summary>

| 操作视频 | 跟着做 | 时长 |
|:--|:--|--:|
| [▶ 首页与引导](https://timpickle.github.io/playbook-studio-web/learn/?lesson=start) | 用 11v11 Mesh 找战术，返回时保留筛选 | 0:44 |
| [▶ 路线编辑](https://timpickle.github.io/playbook-studio-web/learn/?lesson=editor) | 先复制，再画两段跑动，撤销最后一个点 | 0:48 |
| [▶ 传球时序](https://timpickle.github.io/playbook-studio-web/learn/?lesson=timing) | 让 Y 晚启动，调整 QB 出手和接球时间 | 0:51 |
| [▶ 5 人腰旗](https://timpickle.github.io/playbook-studio-web/learn/?lesson=flag) | 布置右侧三接球手，再补齐五名防守球员 | 0:52 |
| [▶ 手机画板](https://timpickle.github.io/playbook-studio-web/learn/?lesson=mobile) | 用手指选 QB、落点、撤销和收笔 | 0:48 |

</details>

<details>
<summary><strong>02　讲清一次配合</strong>　演练 · 讲解 · 分享 · 球员</summary>

| 操作视频 | 跟着做 | 时长 |
|:--|:--|--:|
| [▶ 战术演练](https://timpickle.github.io/playbook-studio-web/learn/?lesson=rehearsal) | 拖到 2.0 秒，半速看球飞到 Y 手里 | 0:53 |
| [▶ 数字球场](https://timpickle.github.io/playbook-studio-web/learn/?lesson=digital) | 切换 3D、明暗与网格，定格出手 | 0:42 |
| [▶ 教练讲解台](https://timpickle.github.io/playbook-studio-web/learn/?lesson=film) | 聚焦 H 和 Y，固定参考帧再倒回一秒 | 0:49 |
| [▶ 只读分享](https://timpickle.github.io/playbook-studio-web/learn/?lesson=sharing) | 创建七天团队链接，复制后再撤销 | 1:02 |
| [▶ 球员视角](https://timpickle.github.io/playbook-studio-web/learn/?lesson=player) | 在手机选 Y，只循环出手到接球的一秒 | 0:49 |

</details>

<details>
<summary><strong>03　设计与读图</strong>　设计 · AI · 战局 · Madden</summary>

| 操作视频 | 跟着做 | 时长 |
|:--|:--|--:|
| [▶ 战术设计师](https://timpickle.github.io/playbook-studio-web/learn/?lesson=designer) | 试跑腰旗范例，检查交叉间距并另存 | 0:52 |
| [▶ 模型接入](https://timpickle.github.io/playbook-studio-web/learn/?lesson=model) | 填写服务配置，只改教练笔记，再退回上一版 | 1:09 |
| [▶ 板内助手](https://timpickle.github.io/playbook-studio-web/learn/?lesson=assistant) | 看本地复盘，拖动分隔线比较镜像前后 | 0:58 |
| [▶ 战局分析](https://timpickle.github.io/playbook-studio-web/learn/?lesson=analysis) | 固定进攻，替换防守，用资料核查判断 | 0:55 |
| [▶ Madden 战术库](https://timpickle.github.io/playbook-studio-web/learn/?lesson=madden) | 筛可编辑条目，对照原图校正路线 | 0:53 |

</details>

<details>
<summary><strong>04　带队与交付</strong>　名单 · 权限 · 导入 · 打印</summary>

| 操作视频 | 跟着做 | 时长 |
|:--|:--|--:|
| [▶ 名单与首发](https://timpickle.github.io/playbook-studio-web/learn/?lesson=roster) | 录入 18 号，给 X 指定首发和替补 | 1:07 |
| [▶ 成员与历史版本](https://timpickle.github.io/playbook-studio-web/learn/?lesson=team) | 加只读成员，下载备份，核对恢复目标 | 1:04 |
| [▶ JSON 导入](https://timpickle.github.io/playbook-studio-web/learn/?lesson=import) | 下载样例，追加战术，演练验证接球 | 0:46 |
| [▶ 图片识别](https://timpickle.github.io/playbook-studio-web/learn/?lesson=vision) | 下载练习图，选规则，核对预览后导入 | 0:57 |
| [▶ 导出与打印](https://timpickle.github.io/playbook-studio-web/learn/?lesson=export) | 备份 JSON、导出 PNG、排九格腕带卡 | 1:00 |

跟练素材　[pilot-a.json](samples/coach-film/pilot-a.json) · [Mesh.png](docs/learn/Mesh.png)

</details>

视频为中文界面无声录屏，配中英文字幕和逐步讲解。团队、分享与模型演示使用本地模拟数据。课程页标出了实际操作需要的账号或模型。

### 读图挑战 · 谁跑得更深？

看 H 和 Y 的轨迹。四分卫在 **2.0 秒** 出手，谁在开球线（LOS）前方跑得更深？点你的选择，看完再去讲解台验证。

[![Mesh 路线示意图，进攻方向向上。H 为薄荷绿，Y 为金色。](docs/assets/learn/mesh.svg)](https://timpickle.github.io/playbook-studio-web/learn/?lesson=film#step-2)

<details>
<summary><strong>我选 H</strong></summary>

**答对了。** H 的纵深是 7.5 码，Y 是 4.5 码，相差 3.0 码。倒回 1.0 秒，两人只差 1.0 码。 [固定出手帧，倒回一秒 →](https://timpickle.github.io/playbook-studio-web/learn/?lesson=film#step-5)

</details>

<details>
<summary><strong>我选 Y</strong></summary>

**Y 接到了球，H 跑得更深。** 沿着图上的横线读数，Y 在开球线前 4.5 码，H 在 7.5 码。 [切到 Y 的手机视角，慢放接球 →](https://timpickle.github.io/playbook-studio-web/learn/?lesson=player#step-4)

</details>

## 宣传片

**《出手之后的一秒》** · 40 秒 · 1080p · 原创配乐

[![Mesh 浅交叉动态预览，H 和 Y 拉开间距，四分卫在 2.0 秒出手，球在 3.0 秒到达 Y，球员在手机上分段复盘](docs/assets/readme/playbook-studio-promo-preview.gif)](https://github.com/TIMPICKLE/playbook-studio-web/raw/main/docs/assets/readme/playbook-studio-promo.mp4)

[▶ 观看或下载有声完整版](https://github.com/TIMPICKLE/playbook-studio-web/raw/main/docs/assets/readme/playbook-studio-promo.mp4) · [查看仓库中的 MP4](docs/assets/readme/playbook-studio-promo.mp4)

<details>
<summary>按时间看演示</summary>

| 时间 | 镜头 |
|---|---|
| 00:00 | 一条路线画出 Playbook Studio 的标志。 |
| 00:04 | 在战术本里找到 Mesh，再用独立的 5 人腰旗范例看一次快传。 |
| 00:12 | 回到 11 人制 Mesh，从平面战术板切入数字球场。 |
| 00:16 | 跟住 H 和 Y。四分卫出手时，谁跑得更深？ |
| 00:22 | 教练讲解台定格在 2.0 秒。H 跑到开球线前 7.5 码，Y 跑到 4.5 码。 |
| 00:26 | 跟着传球看到 3.0 秒。球员在手机上选中 Y，半速循环练习这一秒。 |

</details>

## 跟着练一次

<details>
<summary>查看首页、教练与球员的操作截图</summary>

在**首页**搜索阵型、人员组、人数或教练笔记里的词，可以试试 `11v11` 或 `5 人腰旗`。选中「防守」再点「新建战术」，新战术会从防守阵型起步。在同一标签页返回战术本时，原来的搜索和筛选仍在。云端用户还能点标题切换战术本。

![战术本首页，包含战术缩略图、搜索、攻防筛选和三个本地范例](docs/assets/readme/studio-play-library.webp)

1. **教练**打开 **Mesh · 浅交叉**，进入「讲解」，对比出手时 H 与 Y 的纵深。[查看操作步骤](#用-mesh-讲清一次出手)。
2. **球员**打开教练发来的云端只读链接，在「我的位置」选择 **Y**。选中 **QB 出手 → Y 接球**，点 **0.5×** 和「循环这段」。画面在接球瞬间稍作停留，再从出手开始。切换位置或拖出片段即可退出分段循环。

<p align="center">
  <img src="docs/assets/readme/mobile-studio-workspace.webp" alt="教练在手机上编辑 Mesh 战术" width="38%">
  &nbsp;&nbsp;
  <img src="docs/assets/readme/player-rehearsal.webp" alt="球员选中 Y，打开 0.5 倍速，循环练习 2.0 秒至 3.0 秒的传接球" width="38%">
</p>

</details>

## 能做什么

<details>
<summary>展开桌面截图与完整功能表</summary>

![深色工作室主题的桌面工作台：顶部模块导航、左侧战术本与 Madden 入口、中央球场、右侧属性与 AI 助手任务区](docs/assets/readme/studio-workspace-dark.webp)

| 功能 | 说明 |
|---|---|
| **战术编辑** | 支持 **5 人制腰旗** 以及 6、7、8、9、11、12 人制。可整组选中球员，绘制路线、阻挡、预动、传球与覆盖区域，添加文字，镜像或套用阵型模板。 |
| **教练讲解台** | 桌面全屏 Coach Film 演示与回放教学，定格出手／到达关键帧、对照两名球员纵深、固定参考帧并保存本机提问课件 |
| **AI 战术设计** | 从首页描述打法，生成可编辑草稿，预演、追改或退回上一版，确认后保存为新战术。三套本地范例可直接演练。[设计方案与验收](docs/AI_PLAY_DESIGN.md) |
| **首页** | 按名称、阵型、人数、人员组或笔记搜索，筛选收藏、进攻、防守和特勤。点战术卡上的 **AI 复盘** 查看实测间距和传球时间。拥有编辑权限时可手动新建或导入。 |
| **新手引导** | 手动启动，不自动弹出。桌面端在语言切换旁，移动端在 `⋯` 菜单中。 |
| **导入战术** | **导入** 提供两条路径：导入战术本 JSON 无需模型；图片或 PDF 在独立窗口中识别，需要视觉模型和 API Key。 |
| **云端只读分享** | `owner` 可创建公开或团队链接，`editor` 只能创建团队链接，`viewer` 不能创建链接。选择 1、7 或 30 天有效期，复制链接或展示二维码。可提前撤销链接。 |
| **战术演练** | 播放、暂停、循环、调速和时间轴；可视化检查球员路线与传接球时序 |
| **战术本与球员** | 进攻／防守／特勤分类，收藏、笔记、自定义阵型，以及按人员组管理的比赛日 **DEPTH CHART** |
| **Madden 战术库** | 新版紧凑暗色抽屉，覆盖 **13 支 NFL 球队、1,827 个条目（1,056 个可编辑）**；筛选、预览后点击或拖入战术本 |
| **AI 战术板助手** | 本机就能摆防守、检查或互换路线。连接模型后可描述特殊站位、检索 Madden 战术、控制演练与教练讲解台 |
| **AI 战局分析** | 免 API Key 即可查看高对比攻防叠图、图面事实简报与教练知识证据；连接模型后生成有来源的条件化推演与可转入编辑器的修改建议 |
| **团队协作** | 云端自动保存、成员权限（管理员／编辑者／只读）、跨设备访问、冲突处理与最近 20 个历史版本恢复 |
| **导出与打印** | PNG、SVG、JSON，以及 A4 战术本、腕带卡和 Call Sheet |

支持简体中文与英文，统一采用 **Dark Studio** 深色工作室界面。手机和 iPad 提供专为触控重设计的移动工作台与 `⋯` 溢出菜单；桌面支持传统平面球场与数字化 3D 战术板切换。[UX 改造与验证记录 →](docs/UX_REDESIGN.md) · [非 AI 严格验收记录 →](docs/acceptance/README.md)

</details>

## 在线体验

访问 **[在线体验版本](https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html)**，使用以下任一体验账号登录 **C组（C组 · 战术本）**：

| 账号 | 权限 | 密码 |
|---|---|---|
| `team_c_01` | Owner | `797016` |
| `team_c_02` | Editor | `604869` |
| `team_c_03` | Editor | `432973` |
| `team_c_04` | Editor | `146939` |
| `team_c_05` | Editor | `375900` |

## 快速开始

1. 打开[在线体验版本](https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html)，使用上方体验账号登录，选择 **Mesh · 浅交叉**。
2. 拖动球员调整站位。点 **添加对象 → 添加防守阵型**，选择 3–4、4–3 等预设或已存阵型，也可[按人数排阵](docs/USER_GUIDE.md#加入或更换防守)。5 人腰旗支持一键添加 5 名对手。
3. 选中球员，按 `R` 并点击路线点。画线时按 `Ctrl/Cmd+Z` 撤销一个点，按 `Ctrl/Cmd+Shift+Z` 恢复。按 `Enter` 完成后，再撤销就会撤回这次编辑。
4. 切到 **「战术演练」**，按空格播放／暂停，拖动时间轴检查跑位；桌面点击标题旁 **「讲解」** 进入全屏讲解台。
5. 导出 JSON 备份；需要球队独立私有部署与持久化时，按下方 Skill 在本机部署完整服务。

[完整图解教程、快捷键与 DEPTH CHART 操作 →](docs/USER_GUIDE.md)

## 数字化战术板

### 用 Mesh 讲清一次出手

在桌面打开 **Mesh 浅交叉**，点战术标题旁的 **讲解**。点时间轴上的 **出手 2.0s**，再选 **H** 和 **Y**。球停在 QB 手上，画面同时给出两人的开球站位、近期跑位和纵深差。此时 H 比 Y 深约 **3.0 码**，拖回 1.0 秒，两人只差 **1.0 码**。固定参考帧再拖动，可以同时指给队员看差距怎样形成。按 `Esc` 或点「返回编辑」继续原先的工作。

![Mesh 出手时刻，聚焦 H 和 Y，在球场与侧栏核对约 3.0 码纵深差](docs/assets/readme/coach-film-room.jpg)

讲解台里的 **AI 助手** 可以连续执行「停在出手，比较 H 和 Y，固定这一帧，再倒回一秒」，读取场上的实际停点和纵深，并按教练指令编排本机课件。[讲解工具与回执](docs/COACH_FILM_COMMANDS.md)

本机课件可以保存三个停点，每个停点记住问题、答案和聚焦球员。下次在同一工作区打开这套战术，可以直接续编。投屏提问时，队员能看场上站位，点「揭示」后才出现答案和纵深读数。即使焦点在球员身上，教练也能用 `Alt+↑` 和 `Alt+↓` 切换停点。

战术定义了有效传球时，时间轴会标出「出手」和「到达」。纯防守布阵按编排显示球权，无比例的场地显示相对纵深。手机和 iPad 使用触屏工作区。

[打开在线体验版本](https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html#editor) · [试用本机课件](https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html?filmPilot=lesson#editor) · [试教材料与两套战术](docs/COACH_FILM_PILOT.md) · [讲解台验收记录](docs/acceptance/COACH_FILM.md)

### 在数字球场编辑与演练

在桌面编辑器选择 **显示模式 → 数字化模式**。点击球场上方的明暗切换按钮，即可在石墨深色与冷银浅色之间切换。选中一枚棋子后，它的路线会加粗，方便对照队友的站位。

![桌面数字战术板中的 Mesh 浅交叉与 3D 球场](docs/assets/readme/digital-workspace.webp)

- **改线**：让 AI 把 X 的 Go 改为 Post，重合的起跑段保持原位，新的内切段描亮一次。预览中按下鼠标即可接管，应用后可一键撤销。
- **演练**：切到「战术演练」，拖动时间轴查看四分卫出手和接球时刻。暂停后导出 PNG 会保留当时的球位和路线（WebGL 就绪导出透视图，兼容视图导出平面图）。
- **拖动与回看**：拖动球员时，棋子与关联路线在同一次刷新中移动；快速拖动时间轴时持续对齐最新位置，松手后停在最终时刻。

[验收画面与导出样例](docs/DIGITAL_BOARD_ACCEPTANCE.md) · [性能实测与设备条件](docs/DIGITAL_BOARD_PERFORMANCE.md)

## AI 功能

首页起草、板内助手、战局分析和视觉导入共用浏览器模型连接。想试用时，可以先在首页选择 **5v5 · 斜插配短外切**，或点已有战术的 **AI 复盘**，这两步都无需密钥。模型生成需要自行配置支持工具调用的模型。

**试练一份本地草稿。** 打开「斜插配短外切」，切到 **0.5×**，点 **1.8 秒**的计划传球，预览会突出显示 QB 和 X。点「拉开间距」等提示词可补充改图指令，也可以把复盘数据带进输入框。确认后再发给模型，保存时会新建一套战术。

![AI 战术设计中的本地腰旗范例，定格传球后突出显示四分卫和接球目标](docs/assets/readme/studio-play-designer.webp)

### 1. 板内 AI 助手（编辑、演练与讲解控制）

桌面端从右侧 **AI 助手** 标签打开，也可以将面板切为浮窗。手机上点底栏的 **AI 助手**。改图时可以先预览、演练，再决定是否应用。

- **先校验再讲球**　在原始 Mesh 发送 `Y 改成 8 码 dig，晚启动 4 秒`，点 **查看问题**。第 3 秒球已到，Y 还要等 1.2 秒才启动。可保留快传，或先起草新的传球时间。[跟练战术校验](docs/AI_GUIDE.md#战术校验)
- **不填密钥试一轮**　打开原始 Flood，依次发送「添加防守阵型 3-4」「互换 Y 和 Z 的路线」「查看 Y 和 Z 的主路线」。在同一张[待应用预览](docs/AI_GUIDE.md#不填密钥试一轮)里核对防守和路线。
- **继续修改**　未应用时可以直接追加要求。若要删去部分修改，按轮勾选要保留的内容，再点 **更新预览** 或 **更新并演练**。在同一页面切换战术再回来，点 **重新预览** 核对整组方案。确认后点 **应用修改**，可一次撤销整组。[如何继续、撤回或放弃](docs/AI_GUIDE.md#连续对话与草稿)
- **连接模型后**　可以描述球队的特殊站位，或试试「OL 全线向左做 zone 阻挡」「复制当前战术」。先看预览里的球员、路线和时序，再决定是否应用。
- **演练与讲解**　可调整速度、缩放球场、检索 Madden 战术库，或在教练讲解台中定位关键帧、对照纵深和编排本机课件。

![Mesh 预览定格在第 3 秒，QB 和 Y 由虚线圈标出，右栏提示球比 Y 起跑早到 1.2 秒](docs/assets/readme/coach-check-zh-CN.jpg)

点 **校验战术** 检查原图，有修改时可发送 `校验战术` 检查最新预览。换防守后，逐段选择新对手，点 **预览对位** 核对整组阻挡。手机点 **看球场** 查看高亮。顶栏会分开显示战术保存情况与未应用的 AI 修改，刷新前请先处理草稿。

### 2. AI 攻防战局分析（免 Key 简报 + 条件化推演）

在编辑器打开 **AI 助手 → 专业战局分析**，选择同一战术本中的一攻一守。无需密钥即可查看图面简报、镜像防守。镜像只影响叠图，原战术保持不变。

- **免 API Key 立即可用**：立即渲染高对比 Dark Studio 攻防叠图，计算图面事实简报并召回内置 13 条双语教练原则或本机导入的球队知识包（支持 Markdown / TXT / JSON 及 PDF 本地预处理）。
- **连接模型深度推演**：结合覆盖假设（未知 / Cover 3 spot / Cover 3 Match / Cover 2 / Cover 2 Read / Man）与指定球员观察视角，输出带可点击证据高亮的条件化情景，支持继续追问，并可将修改建议一键带回编辑器（**不会自动覆盖原图**）。

![AI 战局分析深色工作台：左侧设置与模型连接，中央高对比攻防叠图，右侧免 Key 图面简报与知识证据](docs/assets/readme/ai-matchup-analysis.webp)

### 模型接入与安全边界（BYOK）

| 服务商 | 支持的 API 格式 | 说明 |
|---|---|---|
| **DeepSeek** | OpenAI Chat Completions、Anthropic Messages | 预设端点，无需手填 URL |
| **Anthropic / Claude** | Anthropic Messages | 预设端点（Messages 指 API 格式，非 CLI 登录） |
| **OpenAI** | OpenAI Chat Completions、OpenAI Responses | 预设端点，应用自动管理无状态 Responses 续接 |
| **OpenRouter** | OpenAI Chat Completions、OpenAI Responses | 预设端点，适合多模型切换 |
| **其他兼容服务** | 以上全部三种格式 | 填写 HTTPS 基础地址（不自动补 `/v1`）；本地完整版需配置 `AI_ALLOWED_HOSTS` |

- **使用自己的模型账号**　在浏览器的 **模型设置** 中填写服务商、支持工具调用的模型 ID 和 API Key。请按账号可用的模型核对预填值。本机示例不会验证密钥。要检查连接，可在示例战术上试试[指定特殊站位](docs/AI_GUIDE.md#用自己的阵型和路线)。
- **密钥只在本页临时保留**　浏览器保存服务商、模型等偏好。刷新、切换语言或退出登录后需重填密钥。免登录版由浏览器直连，完整版经服务器转发模型请求。部署服务不会提供模型额度。

**[AI 功能详解：配置、操作示例、知识库、常见问题与能力边界 →](docs/AI_GUIDE.md)** · **[AI 协议、限流与安全契约参考 →](skills/playbook-studio-local-deploy/references/ai-providers-and-protocols.md)**

## 战术库与球员管理

新版 **Madden NFL 战术库** 采用紧凑暗色抽屉，覆盖 13 支 NFL 球队、1,827 个条目（其中 1,056 个可编辑），支持按球队、阵型与「仅看可编辑」筛选后点击加入或拖入战术本。**可编辑条目**支持改线、整理锋线间距、原图对照与演练；**原图条目**用于查看、收藏、笔记和导出（原图不会自动转为可编辑路线）。

在 **「球员·DEPTH CHART」** 中查看各人员组的首发与替补；编辑器可按位置匹配并应用已有首发，同时保留原有站位和路线。[操作教程](docs/USER_GUIDE.md) · [Madden 数据说明](docs/MADDEN_BATCH.md)

![新版紧凑暗色 Madden 战术库抽屉，展示 13 支 NFL 球队标签、筛选条件与可编辑战术卡片](docs/assets/readme/madden-library-drawer.webp)

## 移动端与数据保存

- **移动端触控工作台**：重设计后的 Dark Studio 移动端界面针对手机和 iPad 触控优化，提供紧凑球场画布、底部触控工具条，以及标题栏 `⋯` 溢出菜单（镜像、复制、Madden 战术库、导出、打印、切换语言与重看新手引导）。
- **在线体验版本／本地完整部署**：以战术本为单位共享，管理员／编辑者／只读成员权限独立，支持恢复最近 20 个已保存版本。
- **本地静态预览**：运行 `npm run start:local` 时数据保存在当前浏览器，不会自动跨设备同步；清理浏览器数据前请导出 JSON。
- **显示与布局**：桌面支持画板缩放、展开与可调侧栏；数字化视图在 WebGL 不可用时自动切到可操作兼容视图。

**两种 JSON 各有用途。** 导出「当前战术」会保留图上的位置和姓名，省去球员名单、人员绑定、深度表与自定义阵型库。备份整支球队时请选择完整战术本。如果本地存储失败，请先重试保存或导出备份，再关闭页面。

[云端协作与旧数据迁移](docs/USER_GUIDE.md#云端协作与数据保存) · [触摸设备说明](docs/TOUCH_WORKSPACE.md) · [数字化战术板](docs/DIGITAL_BOARD.md)

## 本地完整部署（推荐）与 AI Agent 部署 Skill

推荐在本机运行完整的前端、Cloudflare Worker API、持久本地 D1 数据库和团队账号（需要 **Node.js 24**，最低 **22.13.0**）。

### 方式一：交给 AI Agent 自动部署（内置标准 Skill，推荐）

本仓库内置符合 Agent Skills 开放规范的完整本地部署技能包，兼容 **Claude Code、Codex、Cursor、Antigravity、OpenCode** 等主流编码 Agent：

- **仓库根入口**：[`AGENTS.md`](AGENTS.md)（自动引导与安全红线）
- **核心技能文档**：[`skills/playbook-studio-local-deploy/SKILL.md`](skills/playbook-studio-local-deploy/SKILL.md)（7 阶段可执行编排：环境与 LangSmith/OTEL 503 预检 → 构建 → 只读探针 + 安全 D1 迁移 → 临时文件创建账号 → 关闭初始化入口与清理 → AI 接入/网关配置 → 验收与结构化交付报告）
- **配套参考模块**：
  - [`references/ai-providers-and-protocols.md`](skills/playbook-studio-local-deploy/references/ai-providers-and-protocols.md)（5 服务商 × 3 协议、真实模型 ID 提醒、`AI_ALLOWED_HOSTS` SSRF 规则、LangSmith 503 陷阱与全部限流/字节上限）
  - [`references/troubleshooting.md`](skills/playbook-studio-local-deploy/references/troubleshooting.md)（HTTP `400`–`504`、D1、重建清空 `.dev.vars`、`127.0.0.1` vs `localhost`、Ollama 限制排查矩阵）
  - [`references/verification-checklist.md`](skills/playbook-studio-local-deploy/references/verification-checklist.md)（CLI/HTTP 自动化验收脚本与标准交付汇报模板）

克隆仓库后，直接把下面这段指令发给您的 AI Agent：

```text
请先阅读仓库根目录 AGENTS.md 与 skills/playbook-studio-local-deploy/SKILL.md（含 references/ 参考文档），按其中的 7 阶段流程在本机完整部署 Playbook Studio，默认不发布公网。
严格遵守安全红线（保留已有 .wrangler/state/、先检查 LangSmith/OTEL 环境变量、只通过受忽略本机文件处理账号与 PLAYBOOK_SETUP_KEY、初始化后立即关闭 bootstrap），完成后按 verification-checklist.md 验收并给出结构化交付报告与浏览器内 AI 配置步骤。
```

### 方式二：手动执行

```bash
git clone https://github.com/TIMPICKLE/playbook-studio-web.git
cd playbook-studio-web
npm run install:ci
npm run build
```

接着按 **[部署手册的六步流程](docs/AGENT_DEPLOYMENT.md)** 初始化本机 D1 数据库和团队账号，再启动服务并打开 `http://127.0.0.1:8787/editor/index.html`（请勿用 `npm run dev` 或 `/editor/local.html` 替代完整部署）。

**使用模型时请在浏览器中配置自己的服务商、模型 ID 和 API Key。** [本机指令](docs/AI_GUIDE.md#不填密钥试一轮)无需密钥。完整设置见[AI 功能配置](docs/AGENT_DEPLOYMENT.md#ai-功能配置)。

只需免登录静态体验时，运行 `npm run start:local` 并打开 `http://localhost:3000/`（不含账号与后端 API）。

```bash
npm run check       # JavaScript 语法检查
npm run typecheck   # TypeScript 检查
npm test            # 自动化测试
npm run dev         # Vinext 开发环境（含 mockAuth，仅用于开发）
```

GitHub Pages 与公网部署方式见[部署手册附录](docs/AGENT_DEPLOYMENT.md#附录其他部署方式)。

## 文档导航

[使用体验评审与复测步骤](docs/PRODUCT_REVIEW.md)

| 文档 | 内容 |
|---|---|
| [Agent 本地部署 Skill](skills/playbook-studio-local-deploy/SKILL.md) / [AGENTS.md](AGENTS.md) | 面向编码 Agent 的 7 阶段本机部署、AI 协议契约、排障矩阵与验收模板 |
| [部署手册](docs/AGENT_DEPLOYMENT.md) | 面向人工阅读的本地完整部署、AI 配置、日常维护与托管附录 |
| [AI 功能详解](docs/AI_GUIDE.md) | 本机指令、模型配置、连续改图、知识库、数据边界与问题排查 |
| [使用指南](docs/USER_GUIDE.md) | 图解教程、5 人腰旗、按页引导、DEPTH CHART、演练、Madden 与协作 |
| [Web 平台优化](docs/WEB_PLATFORM_OPTIMIZATION.md) | 按需加载、局部渲染、原生弹窗与可重复审计 |
| [AI 命令架构](docs/EDITOR_COMMAND_ARCHITECTURE.md) / [工具流程](docs/BOARD_ASSISTANT.md) | 手动与 AI 的共享执行器、预览和撤销 |
| [AI 分析研究](docs/ai-analysis/README.md) | 竞品、知识库架构、实施与评估记录 |
| [云端架构](docs/CLOUD.md) / [多语言开发](docs/I18N.md) | API、数据、身份接入与国际化 |
| [设计](docs/DESIGN.md) / [液态材质](docs/LIQUID_MATERIALS.md) / [验证记录](docs/VALIDATION.md) | 交互、视觉与回归说明 |
| [公开脚本调查](docs/PUBLIC_BUNDLE_STATIC_FINDINGS.md) / [复现说明](docs/REA_REPRODUCE.md) | 公开资料研究与复现记录 |

## 使用边界与许可

- 演练是教学图示，AI 分析是辅助复核，不模拟真实比赛物理，也不预测比赛结果。
- 项目独立实现，不连接 Playmaker X 后端；未验证其文件格式兼容性。
- 源代码采用 [MIT License](LICENSE)。Madden / Huddle.gg 原图及第三方组件保留各自许可，**不由本项目 MIT 许可覆盖**。[完整使用边界](docs/USER_GUIDE.md#使用边界与许可)

## 赞助者

欢迎个人、团队和企业[提交赞助合作意向](https://github.com/TIMPICKLE/playbook-studio-web/issues/new?template=sponsorship.yml)，由维护者 [@TIMPICKLE](https://github.com/TIMPICKLE) 回复。目前未公布收款渠道，此入口仅用于洽谈合作。

![三个赞助者预留展示位，并非已有赞助者](docs/assets/brand/sponsor-placeholders.svg)

<details>
<summary>合作流程与展示规则</summary>

目前未公布经确认可用的 GitHub Sponsors 或其他收款渠道；此入口仅用于洽谈合作，不接受付款。请勿在公开 Issue 中提交支付信息、证件、合同或其他敏感资料。

1. 提交支持方式、合作目标和期望展示方式；金额与私人联系方式可暂不提供。
2. 维护者回复后，双方先确认适合的私下联系渠道，再沟通金额、周期和具体条款。任何付款均需另行确认正式渠道。
3. 合作确认且支持实际落实后，经赞助者同意，再通过 PR 更新中英文 README 的展示信息；提交意向不会自动获得展示位。

**展示规则：**可选择署名、名称 / Logo 与一个官网链接，或保持匿名；内容、顺序及展示期限由双方事先确认，不按未经约定的金额排名。展示不代表产品背书，也不附带代码合并、功能排期或独家权益承诺。名称、链接或期限变更以及退出展示，可在原 Issue 中联系维护者。

</details>
