# 战术板共享命令架构

按钮、属性表单、助手快捷指令和模型提案共用领域执行器。编辑器决定权限、图面是否合法、哪些状态可变、何时需要人确认。可直接判断的请求由本地代码处理，开放式任务由模型规划。

## 能力定义与发现

| 模块 | 职责 |
|---|---|
| [editor-play-commands.js](../web/editor-play-commands.js) | 当前战术的对象、属性、阵型和人员命令；集中定义 schema、执行逻辑及摘要。 |
| [editor-actions.js](../web/editor-actions.js) | 战术本事务、本机控件和文件交互命令；定义执行通道、破坏性标记、撤销策略与 UI 绑定。 |
| [editor-capabilities.js](../web/editor-capabilities.js) | 汇总可发现的能力，结合参考图、工作区上下文及只读状态说明可用条件，提供命令参数 schema。 |
| [assistant-language.js](../web/assistant-language.js) 和 [assistant-decision.js](../web/assistant-decision.js) | 识别完整指令、生成候选、在临时图上按顺序绑定多步操作，并核对模型提交结果。 |
| [assistant-targets.js](../web/assistant-targets.js) | 解析标记、球员身份、同名位置和多选。核对用户要求保留的对象。 |
| [formation-layout.js](../web/formation-layout.js) 和 [formation-operations.js](../web/formation-operations.js) | 按攻防方及人数编译阵型，处理替换、保留另一侧和清理失效引用。 |
| [route-exchange.js](../web/route-exchange.js) | 选择主任务、迁移几何与时序、校验边界和阻挡目标。 |
| [operation-bindings.js](../web/operation-bindings.js) | 校验组内对象别名与新阵型球员槽位。只解析引用字段，不替换文字内容。 |
| [assistant-tools.js](../web/assistant-tools.js) | 读取真实对象和编辑器上下文，发现能力，执行试算，记录预览证据。 |
| [app.js](../web/app.js) | 将手动入口和 AI 结果接到相同领域逻辑，执行应用、撤销、本机操作和浏览器交互。 |

模型可用 `list_capabilities` 按 `play`、`workspace`、`local`、`interaction` 查询能力，再用 `get_command_schema` 获取已注册命令的参数。`read_board` 返回图面对象，`read_editor` 返回真实战术 ID、名单、保存的阵型、人员组和当前视图状态。语义路线、阻挡、预动等操作仍由 `preview_edit` 的统一 schema 定义。

不能仅在提示词中宣称支持一个功能。增加能力需要同步完成可执行命令、宿主接入、可发现描述和回归验证。

完整识别的复合指令在临时战术上逐步编译。开放请求可能先由模型创建、清理或调整对象，再执行明确指令。[试算回放](../web/assistant-proposal.js)用同一套命令、引用和 ID 重建每步操作前的战术，[结果核对](../web/assistant-decision.js)在对应步骤检查已识别的球员、路线和防区。未满足的要求通过 `remaining` 交给模型继续处理，不能把部分成功的试算作为完整结果提交。中间图面留在本地执行上下文，工具只返回必要的测量结果和可继续使用的引用。

模型 HTTP 协议由独立的 [共享适配层](../web/model-protocol.js) 处理，支持 Chat Completions、Anthropic Messages 与 Responses。命令注册表不依赖某家服务商的消息结构；三种格式均转换为相同的内部工具消息。详见[接口与续接说明](BOARD_ASSISTANT.md#模型接口)。

“改图／找战术”只表达当前偏好，不裁剪工具权限。查看防守图时仍可检索并导入进攻战术；实际写入权限、参考图和设备条件由执行层检查。

## 三种执行方式

```mermaid
flowchart TD
    U["按钮与属性表单"] --> C["共享命令与参数校验"]
    X["明确的本地指令或候选选择"] --> C
    A["模型发现能力并组织命令"] --> C
    C --> D["数据：试算、预览、应用、撤销"]
    C --> L["本机：执行控件并返回状态"]
    C --> I["交互：继续按钮打开浏览器流程"]
    D --> S["验证并保存一次事务"]
    I --> W["awaiting_user：等待文件或打印操作"]
```

### 数据修改

单战术改图调用共享的 `proposeEdit`，先克隆战术，试算整组并校验完整结果。模型通过 `preview_edit` 请求试算，可用 `extendPreviewId` 追加步骤。提交 `kind=edit` 时，最新有效的 `previewId` 会展开为准确的操作组。历史格式也要通过相同校验。宿主按对象 ID 呈现预览，用户确认后写入一次事务。

战术本级修改使用 `preview_actions → submit_result(kind=editor)`。`play_create`、`play_duplicate`、`play_delete`、`formation_save` 和 `catalog_import` 在克隆工作区中生成计划，先展示变更清单；应用时提交一次编辑事务，可整组撤销。工作区数据变化会使等待中的计划失效，需要重新准备。复制、新建或删除改变当前战术时，助手同步更新作用域。

提案跟踪相关对象和外部依赖。换线需要核对两个球员、主任务与预动，重设阵型还会跟踪阵型来源、原防守集合、阻挡引用与球权。无关修改可在最新状态上重放并重新展示预览。操作必须保持原始指代与顺序，前置步骤失效时整组停止。

### 本机操作

选择对象、绘图工具、历史、演练、视图、布局、筛选、侧栏和切换战术使用 `local` 通道。模型读取编辑器状态并试算参数，宿主通过现有控件执行。普通筛选和视图切换保留待应用的图层。历史修改或处理绘图草稿时会核对相关版本并请求确认。模型不能在有待应用改图时直接切走战术或启动正式演练。教练可在预览中试演。

### 浏览器交互

导出、打印、导入和打开对话框使用 `interaction` 通道。每一步都会单独显示操作目标和范围。教练确认后，该步骤才能进入原有浏览器流程。打开帮助不会一并授权下载或创建副本。

`awaiting_user` 表示流程已准备或已打开，不表示本地文件已被读取、导入已完成、下载已成功保存或打印机已经打印。文件内容仍由用户选择，打印仍由用户在打印流程中完成。不同通道的命令不混在一个操作组中。

## 功能覆盖表

| 战术板功能 | 命令或工具 | 执行结果与边界 |
|---|---|---|
| 添加、命名、移动、换色、换形状、绑定名单球员 | `player_add`、`player_update`、`move_player` | 数据预览；移动保留附属路线关系，绑定已有名单 ID。 |
| 删除球员、路线、区域或文字 | `object_remove`、`remove_route` | 清理失效引用并维持有效持球人；不可删除最后一名球员。 |
| 绘制及修改跑动、阻挡、预动、传球路径 | `route_add`、`route_update`，以及语义 `route`、`block`、`motion`、`pass` | 支持落点、线型、颜色、平滑、末端、可选路线和时序；完整操作组通过数据模型校验。 |
| 概念路线与多人阻挡 | `route`、`block`、`resolve_players` | 根据实际球员、目标、深度和折向生成图面。 |
| 交换、复制或转移主任务 | `route_exchange` | `swap`、`copy`、`move` 两端都要定位。支持自动适配、`relative` 平移和 `landmarks` 保留落点，预动、球员站位和传球目标不随路线互换。 |
| 区域和文字 | `zone_add`、`zone_update`、`annotation_add`、`annotation_update`，以及语义 `zone`、`annotate` | 支持位置、尺寸、颜色、标签和文字；不从防守阵型自动推断覆盖。 |
| 球权和传球时序 | `ball_update`、`pass`、`timing` | 使用存在的球员；接球时间必须晚于出手时间。 |
| 标题、分类、人员组描述、笔记、收藏 | `play_update` | 元数据预览；参考图可修改这些信息。 |
| 镜像、阵型与对手阵容 | `play_mirror`、`formation_apply`、`opponents_set` | 按操作的目标侧和人数编译。替换一侧时保留已存在的另一侧，清理失效任务与目标。没有对手时应用成对保存的本方阵型可一并恢复对手站位。 |
| 添加或重置防守 | `defense_formation` | 指定 `formation`、`formationId`、`alignment` 中的一项。支持预设、数字分组、保存阵型与完整自定义站位。添加要求防守侧为空，替换需明确。覆盖另设。 |
| Madden 锋线间距与已有首发人员组 | `line_space`、`personnel_apply` | 沿用现有安全间距算法和角色匹配；人员组须真实存在。 |
| 新建、复制、删除战术、保存自定义阵型 | `play_create`、`play_duplicate`、`play_delete`、`formation_save` | 工作区变更清单与一次撤销；战术本至少保留一套战术。 |
| 检索和导入 Madden 战术 | `search_madden`、`catalog_import` | 导入只能引用当前实际目录返回的条目，不接受猜测 ID；已有条目可直接定位。 |
| 选择、绘图工具、结束或取消草稿、退回一点 | `selection_set`、`tool_set`、`draft_action` | 宿主执行真实控件；草稿不足有效落点时不能结束。 |
| 撤销与重做 | `history_action` | 点击确认后操作已有历史。确认前历史有变化则停止。 |
| 编辑与演练、播放暂停、重置、循环、速度、时间轴 | `playback_set` | 本机状态；参考图没有可演练轨迹。速度使用现有 0.5、1、1.5、2 倍档位。 |
| 球场主题、码线、姓名、传统与数字模式 | `view_set` | 本机状态；手机和 iPad 沿用传统模式限制。 |
| 缩放、适应、展开、高度、属性栏宽度 | `layout_set` | 使用现有布局范围，不修改战术坐标。 |
| 列表搜索、分类、阵型、攻防战术本筛选 | `filter_set` | 本机列表状态。 |
| 战术列表、属性栏、球场定位与切换战术 | `panel_set`、`play_select` | 使用真实战术 ID，切换时检查未完成草稿。 |
| PNG、SVG、当前战术 JSON、战术本 JSON | `export_request` | 点击「继续」进入真实下载流程，完成状态取决于浏览器。 |
| 打印当前、筛选结果或全部战术 | `print_request` | 打开战术本、腕带或 call sheet 布局；等待用户完成打印。 |
| 导入本地战术本文件 | `import_request` | 打开文件选择器；后续内容校验与确认沿用现有导入流程。 |
| 帮助、新建、导出、人员、Madden、原图对照、恢复与原图转换入口 | `dialog_open` | 逐项确认。原图转换会明确显示创建可编辑副本，并重新检查战术与编辑权限。 |
| 图面问答、高亮和独立攻防分析 | `read_board`、`answer`、`handoff` | 读取事实后回答；战术判断仍需教练核对，对位分析使用独立入口。 |

## 维护与验收

新增能力时，先定义可执行命令、输入和效果，再接入手动入口、工具发现、提案与展示。只有在能验证完整语义和所有目标的情况下才增加本地快捷路径。复杂要求仍可由模型使用同一命令组合解决。录入一条成功用例和一条错误结果拒绝用例，说明应保持不变的图面对象和用户确认边界。

测试至少覆盖共享执行器的手动与 AI 结果一致、预览不保存、操作组原子失败、稳定 ID、失效引用、并发修改、整组撤销，以及浏览器流程的等待状态。脚本化模型验证协议和宿主行为，真实服务商评测用于检查自然语言理解，二者不能互相替代。

## 参考与取舍

- [tldraw Agent starter kit](https://tldraw.dev/starter-kits/agent)：动作模块集中组织 schema、校验、执行及展示，按模式开放能力。本项目借鉴组织方式，保留既有橄榄球领域与 LangGraph。
- [tldraw history](https://tldraw.dev/sdk-features/history)：复杂操作按一次历史事务处理；本项目区分战术数据与本机视图状态。
- [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling)：工具需要明确参数和结果。能力发现使用本项目工具，兼容不同服务商，不依赖特定模型的原生工具搜索。
- [MCP ToolAnnotations](https://modelcontextprotocol.io/specification/2025-06-18/schema#toolannotations)：借鉴只读、破坏性与幂等性描述；这些标记只是说明，真正的可用条件、校验和提交仍由本地代码执行。

OpenAI 的 `strict:true` 有额外 schema 要求，不能对包含可选字段的现有工具盲目开启。应用始终使用同一程序校验器检查输入和结果，服务商格式适配不改变领域约束。
