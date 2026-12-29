# 战术板助手评测

## 离线验收

`decisions.json` 包含 58 个场景，共 86 轮中英文指令。覆盖不同人数制的防守阵型、同名模板、防守人数查询、多路线选择、开球前移动、传球时机、区域覆盖、战术校验、连续修改和澄清。可在仓库根目录执行。

```sh
node scripts/eval-board-assistant.mjs --offline
node scripts/eval-board-assistant.mjs --offline --case compound --concurrency 3
node scripts/eval-board-assistant.mjs --offline --case count-staged
node scripts/eval-board-assistant.mjs --offline --case coach-
node --test tests/assistant-eval.test.mjs tests/assistant-eval-decisions.test.mjs
```

`--offline` 使用项目中的合成数据，无需配置密钥。该模式与 `--run` 互斥。使用 `--out` 可指定完整 JSON 报告路径。完整运行时，`checks` 的前两项合计 86 轮。其余三项是随对应场景执行的附加检查。

| 字段 | 验证内容 |
|---|---|
| `localTurns` | 80 轮整句自然语言经过产品识别和规划，编辑请求进入实际草稿流程。 |
| `scriptedTurns` | 6 轮用预设工具参数调用实际读图、定位、预览、追加和提交校验，检查自定义阵型、复合操作和各步待完成的任务。 |
| `rejectedProbes` | 检查 54 份错误计划是否在指定阶段被拒绝。部分场景用 `validFor` 先证明同一份计划在不同指令下能执行，区分意图不符和计划本身无效。`readOnly` 检查「别改图」等禁改表达，同时确认「不要改 X，换 Y 和 Z」只限定 X。 |
| `deferredProbes` | 13 条带条件、限定词或相互依赖的请求需交给完整规划器。离线仅验证本地不会截断指令或偷换成默认阵型。 |
| `routeChoices` | 每位球员有两条主路线时，分别重放普通互换和保留原落点的全部 8 个按钮，核对实际草稿中的路线组合及几何。 |

人数查询会核对回答中的人数、实际高亮球员和当前或待应用状态，检查未知位置是否保留。连续对话会在同一份待应用的战术上继续。例如先查看 Y 和 Z，再选中 X 和 H，此时「他们俩」和「选中两人」应指向不同球员。两组独立交换还会逐对检查实际折向、码数、原落点和球权，验证无关路线保持不变。

`--case coach-` 单独运行 8 个中英文场景。互换路线后再传球，会先核对首步预览还需要处理的接球人和出手、到达时间，再检查最终动画里的接球点。连续校验会先让 Y 延迟起跑，检查提前到球的提示和高亮对象，再改传球时机，确认旧警告消失。重复安排同一名防守球员的区域时，检查防区与路线的绑定、位置、尺寸和数量。

离线通过率只说明本地规划器和工具协议在这些场景中的行为。脚本工具参数由用例提供，无法据此判断某个模型理解自然语言的能力。历史真实模型报告与离线结果分开保存。

`timing.scope` 区分离线验收和助手调用。离线耗时包含本地计算、附加检查与断言，不能用来估算模型或端到端响应速度。`timing.elapsedMs` 记录执行所选用例的实际耗时，不含生成指纹的时间。为兼容历史报告，`durationMs` 继续记录各用例耗时之和，并发时会重复累计重叠时间。

## 真实模型评测

默认 `--suite legacy` 读取原有 `cases.json` 的 50 个用例，覆盖 9 类改图操作、歧义澄清、连续跟进、Madden 检索、战术问答和分析移交。选择 `--suite decisions` 可把新增的 58 个场景交给模型，`--suite all` 可运行全部 108 个场景。模型只接收当前指令、战术和对话上下文。工具脚本和预期结果不会传给模型。

`--list` 只列出用例，`--run` 才会调用模型。没有 `BOARD_ASSISTANT_API_KEY` 或 `OPENAI_API_KEY` 时，真实模型评测不会发送请求。评测使用合成名单和固定球员 ID，输出不保存 API Key、模型内部推理或 HTTP 请求头。

```sh
node scripts/eval-board-assistant.mjs --list
node scripts/eval-board-assistant.mjs --list --suite decisions

# 在当前 shell 中设置密钥，避免将实际密钥写入文件或命令历史。
read -r -s BOARD_ASSISTANT_API_KEY
export BOARD_ASSISTANT_API_KEY
node scripts/eval-board-assistant.mjs --run --provider openai --model gpt-6.1-terra \
  --concurrency 3 --out /tmp/board-assistant-baseline.json
unset BOARD_ASSISTANT_API_KEY
```

并发默认为 1，允许 1–4。可以通过 `--case followup`、`--limit 5` 选择小范围用例。更换模型或修改提示词、工具描述、结果 schema 后，先运行小范围，再执行全量用例。

JSON 报告记录整体通过率、分类通过数、每轮结果、关键断言失败原因、模型调用数、工具调用数、修正次数与耗时。`outcomes` 按用例文件顺序排列。对话用例会把第一轮实际生成的操作、摘要和完整路线 ID 传入第二次独立调用，再检查是否修改了同一条路线。

报告中的通过率衡量所选指令在指定模型和代码版本下是否满足固定行为断言。它无法证明所有教练表达都能被正确理解，也无法认证战术建议的足球有效性。搜索用例会检查目录来源与可编辑状态，战术理由仍需要人工审查。名称类统计与几何标签质量由独立检索测试核验。

建议在基线记录中注明 Git commit、服务商、模型 ID、运行日期、评测集和失败原因。只有真实运行产生的 JSON 才能作为模型基线。对比前请核对报告中的 `provenance.fixtures` 与 `selectedCasesSha256`。

## 首次基线

2026-11-04 使用 OpenAI `gpt-6.1-terra` 实际运行了三轮，每轮 50 个用例。

| 报告 | 通过 | 说明 |
|---|---|---|
| [第一轮原始记录](baselines/initial.json) | 48/50 | 发现 dyYards 正方向说明缺失；中文深度跟进首轮目标与初始路线相同，模型合理回答无需修改，未满足原用例的 edit 断言。 |
| [协议基线](baselines/protocol-baseline.json) | 50/50 | schema 补充方向说明，中文跟进用例仅该场景改用 8 码初始路线。156 次模型及 HTTP 请求、200 次工具调用、0 次工具错误、0 次校验修正。 |
| [最终源码记录](baselines/gpt-6.1-terra-2026-11-04.json) | 50/50 | 统一剩余结构限制后重跑。159 次模型及 HTTP 请求、207 次工具调用、0 次工具错误、2 次校验修正。 |

后两轮报告包含执行时的代码和用例指纹，明确标记代码来自工作区。首次报告保留原始字节，没有补写后来才增加的指纹。第一轮与后两轮用例的初始状态有所不同，因此只能用来说明修复和测试更正，不能作为同一数据集上的严格前后提升实验。
