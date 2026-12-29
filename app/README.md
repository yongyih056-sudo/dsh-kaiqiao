# 开窍 KaiQiao

> **迁移说明（2026-12-29）**：本文件是早期独立运行版（8787 端口、Express、Vite、手机扫码 relay）的说明，部分内容已不适用于现在的 DSH 插件形态。当前插件请以仓库根目录的 [README](../README.md) 为准：API 以纯 Node HTTP handler 挂在 DSH 的 `webServer` 下，前端是 DSH 主区域的原生 React 面板，没有 8787 服务和 relay 页面。

把一道题（或一个卡住的概念）变成一节能动手玩的互动课：模型用**一次调用**输出一份声明式课程 JSON，前端用**自家的 React/SVG 渲染器**把它画成可拖动的图，服务端用 mathjs 做**确定性校验**。跑在本机，端口 8787，学习记录只存在这台电脑上。

它不做什么：不做账号系统、不上传云端、不做题库检索、不承诺"AI 讲的一定对"（见[已知局限](#已知局限)）。

设计取舍与第一性原理见 [docs/DESIGN.md](docs/DESIGN.md)，本文只讲"是什么、怎么跑、怎么用、边界在哪"。

## 目录

- [快速开始](#快速开始)
- [怎么用](#怎么用)
- [K12 适配](#k12-适配)
- [架构（v5）](#架构v5)
- [16 种可视化工具](#16-种可视化工具)
- [表达式规则](#表达式规则)
- [现成课库与缓存](#现成课库与缓存)
- [离线与外部依赖](#离线与外部依赖)
- [测试](#测试)
- [已知局限](#已知局限)
- [目录结构](#目录结构)

## 快速开始

### 环境

- Node.js 18 或更高（服务端直接用内置 `fetch`，没有第三方 SDK）
- 一个 OpenAI 兼容的 chat-completions 接口（`.env` 里配 `LLM_BASE_URL` + `LLM_API_KEY`）

### 1. 配置 `.env`

项目根目录的 `.env`（服务端启动时自己读，不覆盖已有的环境变量）：

```ini
LLM_BASE_URL=https://api.routerplus.com/v1
LLM_API_KEY=你的key
PORT=8787

MODEL_ARCHITECT=deepseek/deepseek-v4.1-flash-1214
MODEL_TUTOR=deepseek/deepseek-v4.1-flash-1214
MODEL_VISION=deepseek/deepseek-v4.1-flash-1214
```

各变量的用途：

| 变量 | 谁在用 |
|---|---|
| `MODEL_ARCHITECT` | 课程规划（`planLesson`）、作业检查（`checkHomework`） |
| `MODEL_TUTOR` | 问老师（`tutorReply`）、`/api/selftest` |
| `MODEL_VISION` | 带图片的规划、分诊（`triageInput`） |

注意：`.env` 的加载器是逐行 `KEY=VALUE` 解析，**不支持行尾注释**——`MODEL_TUTOR=xxx  # 问老师` 会把注释当成值的一部分。注释请单独占一行。

### 2. 装依赖、构建、启动

```bash
npm install
npm run build      # 前端 React → web/dist
npm start          # node server/index.mjs，监听 8787
```

打开 <http://localhost:8787>。

开发时用 `npm run dev`：同时起服务端（8787）和 Vite（5173，`/api` 代理到 8787），改前端不用重新构建。

### 3. Windows 一键启动

- `启动开窍.bat`：缺 `node_modules` 就 `npm install`，缺 `web/dist/index.html` 就 `npm run build`，然后开浏览器 + 起服务。
- `启动开窍（公网手机）.bat`：同上，另外开一个窗口跑 `node tools/tunnel.mjs 8787`，用 tunnelmole 建一条公网隧道，把地址写进 `data/tunnel-url.txt`，服务端生成二维码时会优先用它。

### 4. 手机访问

服务启动时会把本机所有可达地址打印出来，按优先级分三类：

| 方式 | 怎么来 | 适用 |
|---|---|---|
| 公网隧道 | `node tools/tunnel.mjs 8787`（或第二个 bat） | 任何地方，手机用流量也行 |
| Tailscale | 装了 Tailscale 并登录同一账号，自动识别 `100.64–100.127.x.x` | 长期、任何地方，不用开隧道 |
| 同一 Wi-Fi | 局域网 IP，自动识别 | 在家/办公室，零配置 |

手机端打开首页会自动把「图片」换成「拍照 / 从相册选」，拍完直接开始生成，不用再点按钮。桌面端可以用「用手机拍照」：电脑上出二维码，手机扫码后只做一件事——拍照 → 发回电脑（SSE 实时推送，一次性 token，15 分钟过期）。

## 怎么用

### 首页

- **输入框**：写题目、写一个不懂的概念，或者贴一张图（支持直接 Ctrl+V 粘贴图片）。
- **图片**：桌面端可选文件或用手机拍；手机端直接调后置摄像头。选完图会先在浏览器里做一次质量预检（`web/src/lib/image-quality.js`：太小、太暗、几乎纯色 → 约 100ms 内直接拒绝并说明原因，不用等模型说"没看到题目"）。
- **形象化开关**：默认开。关掉后 planner 只允许输出 `text_steps`（纯文字分步讲解 + 公式），不生成图形和滑块。开关状态存在 localStorage。
- **课程列表**：你自己的历史课程 + 还没打开过的现成课，合成一个列表。现成课点开是毫秒级；历史课程可以删除（二次确认）。

### 生成中

三步进度：读懂题目 → 组织讲法 → 快速自检，带已用时和取消按钮。取消会中断上游请求（`AbortController` 一路传到 fetch），问题和图片都还留在输入框里。

### 课程页

从上到下（单列 900px，像一张讲义）：

1. **互动图**（`VisualExperience.jsx`）：16 种工具之一，配 1–3 个滑块（controls）和最多 6 个实时读数（readouts）。拖滑块，图、读数、公式一起变。打开课程直接看到它，不再先问一道预测题。
2. **讲解与答案卡**（`SolutionCard.jsx`）：先给最终答案，再给 2–6 步推导。放在互动图**下方**——先动手观察，再看解释。文字模式（`text_steps`）本身就是完整讲解，不再叠这张卡。
3. **问老师**（`TutorPanel.jsx`）：桌面右侧滑出抽屉、手机底部弹出，默认收起，不占课程宽度。流式回复，边写边显示。老师能看见界面此刻的真实变量值，也能直接动手改（`setVar` / `setVars`），需要算数时走 `calc` 由 mathjs 算，不许心算。说"换一种讲法"会触发 `rebuild`，重新生成一份不同的可视化方案替换当前课程，对话记录保留。
4. **小测一下**（`QuizOverlay.jsx`）：全屏独立界面，盖住互动图和导师。只有单选题（提示词要求 0–3 道，校验上限 4 道），提交后确定性批改（不调模型），给分数、逐题回顾和解析，可以"再测一次"。没有出题时这个按钮不出现。

### 作业检查

输入是一整页多道题时，planner 判 `homework`，走 `checkHomework`：逐题给「题目 / 答案 / 关键步骤 / 易错点 / 对错判定」，再加薄弱点和下一步建议。每道题下面有「这道题没懂？看互动讲解」，点了就在同一页原地生成这节课。

### 不是学习内容

拍糊了、对着墙拍、纯寒暄、乱码 → 直接回一句短话，不生成任何东西。明显的寒暄/乱码在本地就拦掉（`quickTriage`，不联网）；其余交给模型判 `none`。

### 错误提示

`server/errors.mjs` 把上游错误映射成人话（额度不足 / 忙 / 超时 / 内部错误），provider 的原始报错、计费链接、模型名一律不进浏览器，只写服务端日志。失败时问题和图片都保留，可以一键重试。

## K12 适配

面向小学 1–6 年级、初中 7–9 年级，覆盖数学、语文、英语、物理、化学、生物、历史、地理 8 个学科。

- 学科标签必须带学段（如「初中数学 · 相反数」），不满足会在生成时被校验拦下重试。
- 手机优先：390px 无横向溢出，滑块 44px 高、按钮 ≥36px，正文字号 ≥14px。
- 简体中文、大字、少字、无介绍性文字。
- 覆盖测试 `tests/k12.mjs`：15 道真实题目（两个学段、8 个学科）走完整链路，最近一次 **15 / 15 通过**，真实生成中位 10.3s。

详见 [docs/K12.md](docs/K12.md)。

## 架构（v5）

### 一次调用，一份 JSON

```
POST /api/lesson  (NDJSON 流式阶段事件)
  │
  ├─ 1. 现成课库匹配（文本、无 hint、形象化开）→ 毫秒级返回
  ├─ 2. 缓存命中（同一道题之前生成过）→ 毫秒级返回
  ├─ 3. quickTriage（寒暄/乱码，本地正则，不联网）→ kind: none
  ├─ 4. planLesson —— 一次模型调用，直接输出整节课 JSON
  │       kind: "none" | "homework" | "lesson"
  │       lesson = { meta, diagnosis, visual{tool,config,controls,derived,readouts},
  │                  solution{answer,steps}, tutor{opening,followups}, assessment[] }
  ├─ 5. validateAndBuild —— 确定性校验（结构 + 表达式，mathjs，毫秒级）
  │       失败 → 把具体错误喂回去重试 1 次（难题这次才开 reasoning_effort=low）
  ├─ 6. kind=homework → checkHomework（逐题检查）
  └─ 7. 存 data/sessions/<id>.json，返回
```

关键点：

- **没有"设计 → 写 HTML → 浏览器实测 → 独立复核"这条链了。** v2/v3 的自由 HTML 路线（`architect.mjs`、`browser.mjs`、`kq-toolkit.js`、`HtmlExperience.jsx`）已经删除。
- **校验是确定性的**：`validateAndBuild` 检查每个工具的 config 结构、每个表达式里的名字是否都在允许集合里、每个 `derived` 和 `readout` 能不能用 mathjs 求出一个有限数。不通过就带着错误清单重试一次。
- **重试策略**：第一次 `reasoning_effort: "none"`（快）；只有校验失败才重试，且只有"难题"（带图、输入 > 70 字、或命中几何/函数/证明/最值等关键词）才开 `low`。
- **`maxTokens`**：形象化开 6000，关 3500。

### 导师

`POST /api/session/:id/ask`（`stream: true` 时 NDJSON 流式）：

- 提示词里塞进**界面此刻的真实变量值**（前端每次滑块变化都上报 `varValues`）。
- 返回 `{reply, actions, followups, rebuild}`。`actions` 白名单：`setVar` / `setVars` / `focus` / `play` / `calc`。
- `calc` 是两轮：模型要算数 → 服务端用 mathjs 算 → 结果回喂 → 模型再给最终回复。回复里不许心算。
- 第一轮用 `chatStream` 流式输出，`extractPartialReply` 从半截 JSON 里抠出 `reply` 字段，孩子几乎立刻看到字。
- `rebuild: true` → 调 `generateLesson` 重新生成一份 spec 替换当前课程（保留对话记录，清空小测）。

### 小测

`POST /api/session/:id/grade`：只支持单选 `mcq`，纯字符串归一化比对，**零模型调用**。`POST /api/session/:id/quiz/reset` 重置重测。

### 前端

React 19 + Vite 8，构建到 `web/dist`，Express 直接托管（`assets/` 长缓存，`index.html` 不缓存）。路由用 hash：`#/s/<sessionId>` 打开课程，`#/relay/<token>` 是手机拍照页。同一页内改 hash 也会打开对应课程（`App.jsx` 监听 `hashchange`）。

### 主要 API

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/health` | 健康检查，返回模型配置和现成课数量 |
| GET | `/api/library` | 现成课列表 |
| POST | `/api/lesson` | 生成课程（NDJSON 流） |
| POST | `/api/session/:id/ask` | 问老师（流式） |
| POST | `/api/session/:id/grade` | 小测批改 |
| POST | `/api/session/:id/quiz/reset` | 重置小测 |
| GET | `/api/sessions`、`/api/sessions/:id` | 课程列表 / 单节课 |
| DELETE | `/api/sessions/:id` | 删除课程 |
| POST | `/api/relay`、`/api/relay/:token/photo`、GET `/api/relay/:token/events` | 手机扫码拍照（SSE） |
| GET | `/api/selftest` | 用一次最小调用测模型可达性 |

## 16 种可视化工具

15 种图形工具 + 1 种文字兜底。planner 从菜单里选**一个**，用 `controls` 控制关键量、`readouts` 显示实时结果。

| 工具 | 解决哪类题 | 关键 config | 支持表达式 |
|---|---|---|---|
| `number_line` | 相反数、绝对值、距离、不等式、分数在数轴上的位置 | `min/max/step`、`points[]`、`arcs[]`、`segments[]` | 是（`expr`/`from`/`to`） |
| `coordinate_plane` | 函数图像、抛物线系数、动点、最值、几何坐标 | `xRange/yRange`、`curves[]`（自由变量 `x`）、`points[]`、`segments[]`、`polygons[]` | 是 |
| `bar_model` | 比例、分数、数量对比、行程问题的线段图 | `bars[{label,expr,max,unit,color}]` | 是 |
| `cycle_flow` | 生物过程、步骤、因果链（光合作用、算法流程） | `steps[{title,detail}]` | 否（纯文本） |
| `comparison` | 易混概念对比（两种时态、两种方法） | `columns[{title,subtitle,items,tone}]`、`footer` | 否 |
| `geometry` | 平面几何：三角形/四边形/圆/角/动点；自动标边长、角度、面积 | `points[{id,x,y}]`、`polygons[]`、`circles[]`、`segments[]`、`angles[]` | 是（点坐标、半径） |
| `fraction` | 分数、通分、比较、分数加减 | `rows[{label,num,den,color}]`、`unit` | 是（`num`/`den`） |
| `timeline` | 历史事件、故事发展、过程先后 | `events[{time,title,detail}]` | 否 |
| `circuit` | 串联/并联电路、电阻、分压分流 | `type: series\|parallel`、`battery`、`resistors[{label,value}]` | 是 |
| `lever` | 杠杆平衡、天平、力臂 | `beam`、`fulcrum`、`left[]`/`right[]`（`weight`/`distance`） | 是 |
| `chart` | 条形 / 折线 / 扇形统计图、数据比较与占比 | `type: bar\|line\|pie`、`labels[]`、`values[]`、`unit` | 是（`values`） |
| `particles` | 化学方程式配平、分子构成、原子守恒 | `rows[{label, molecules:[{name, atoms:[{el,count}]}]}]` | 是（`count`） |
| `forces` | 受力分析：重力、浮力、拉力、支持力、摩擦力 | `object{label}`、`forces[{label,value,angle,color}]` | 是（`value`） |
| `place_value` | 数位、位值、读数写数、数的展开式 | `places[]`、`digits[]` | 是（`digits`） |
| `vertical` | 加、减、乘法竖式（自动算进位/退位/部分积） | `op: +\|-\|×`、`a`、`b` | 是（`a`/`b`） |
| `text_steps` | 没有自然数值模型时的诚实兜底；也是「形象化」关闭时唯一允许的工具 | `intro`、`steps[{title,body,formula}]`、`example`、`takeaway` | 否 |

补充说明：

- `geometry` 的视图会自动等比例缩放到刚好容纳所有点；`showSides` 标边长、`showAngles` 标角度、`showArea` 标面积；某个顶点已经有显式 `angles` 标记时不再重复标度数。动点就是把某个点的 `x`/`y` 写成含 `controls` 的表达式。
- `fraction` 支持假分数：`num > den` 会画成多条分数条。
- `circuit` 的电流、电压分配不内置，用 `readouts` 自己算（例如串联 `I = U/(R1+R2)`）。
- `lever` 的 `beam` 默认 10，`fulcrum` 是支点位置（0..beam）。
- 渲染器是 `web/src/components/VisualExperience.jsx`，纯 React + SVG/DOM，没有第三方绘图库。未知工具名会退到 `text_steps`。

## 表达式规则

所有图形坐标、读数、中间量都是**表达式字符串**，由前端 `web/src/lib/expr.js` 求值，服务端用 mathjs 校验。

**允许的写法**：数字、变量名、`+ - * / % ^ ( )`、函数调用。

**允许的函数**（前后端必须一致，改一处要改两处）：

```
sqrt sin cos tan asin acos atan atan2 abs min max round floor ceil pow log exp sign hypot pi PI E
```

**变量从哪来**：

1. `controls[].id`（英文字母/下划线/数字，最多 4 个）；
2. `visual.derived` 里定义过的名字（按书写顺序计算，后面的可以引用前面的，最多 12 个）；
3. 只有 `coordinate_plane` 的 `curves[].expr` 额外允许自由变量 `x`。

**校验会拦什么**：

- 表达式里出现不在上述集合里的名字 → `unknown name "xxx"`；
- `derived` 或 `readout` 求值不是有限数（除零、`sqrt(-1)`、语法错）→ 报错并触发重试；
- `geometry` 里引用了不存在的点 id、多边形少于 3 个点、点 id 重复 → 报错；
- `derived` 里的名字和某个 `controls[].id` 重名 → 报错（否则派生值会把滑块覆盖成常数，读数永远不动）；
- 有滑块但所有 `readouts` 都是常数（不引用任何变量）→ 报错（读数必须真的随滑块变化）；
- `controls` 的 `min >= max`、`value` 不是数字、id 重复、超过 4 个 → 报错；
- `solution.steps` 超过 8 步、`assessment` 出现非 `mcq` 题型 → 报错。

**前端求值器的安全边界**：只允许 `[0-9A-Za-z_+\-*/%^().,\s]`，黑名单拦掉 `window/document/eval/Function/fetch/import/constructor/prototype/this/process/require/...` 等关键字，变量名最多 24 个，用 `new Function` 编译后缓存。它只做算术，不能访问任何宿主对象。

**为什么要有 `derived`**：多步几何/物理题里，模型很容易在"心算化简"时算错。把坐标、长度等中间量显式写进 `derived`，`points`/`segments`/`readouts` 直接引用名字，既减少出错，也让每个数字都能追溯到公式。

## 现成课库与缓存

`server/instant/lessons.json` 里内置 10 节已经用新管线生成、校验通过的课（覆盖 10 种工具，不联网也能打开）：

| id | 题目 | 工具 |
|---|---|---|
| `meeting` | 两人相向而行，几分钟碰面？ | `bar_model` |
| `trapezoid` | 两个梯形拼一拼，面积公式就出来了 | `geometry` |
| `quadratic` | a、b、c 三只手，怎样捏出抛物线 | `coordinate_plane` |
| `photosynthesis` | 叶子里的“太阳能工厂”：光能怎样变成糖里的能量 | `cycle_flow` |
| `presentperfect` | 钥匙丢了：have lost 和 lost 差在哪 | `comparison` |
| `chart` | 把圆切成披萨：扇形统计图怎么画 | `chart` |
| `particles` | 配平不是改原子，是让两边原子数相等 | `particles` |
| `forces` | 木块漂在水上，它到底被谁托着？ | `forces` |
| `placevalue` | 23456 里每个数字到底值多少 | `place_value` |
| `vertical` | 35 + 27 的竖式：个位满十，向十位进一 | `vertical` |

命中规则（`server/library.mjs`）：先按**规范化后的题目文本**精确匹配（去空格、去标点、转小写），再按每个 id 的正则规则匹配（例如 `meeting` 要求同时出现"相遇/相向/迎面"和"米/千米/速度/分钟"）。命中后直接返回，**毫秒级**，不调模型。

命中现成课时会复用已有的会话（按 `templateId` 或标题找，优先保留做过小测、聊过天的那条），避免同一节课在列表里出现多份。

重新生成现成课：`node tools/regen-library.mjs --write [id ...]`（用当前提示词重跑，写入前会过 `validateAndBuild`）。

**缓存**：`/api/lesson` 在内存里维护 `规范化问题 + 形象化开关 → sessionId` 的映射，同一道题第二次问直接返回上次的课。服务启动时从 `data/sessions` 重建缓存，删除课程时同步清理。

## 离线与外部依赖

**一条命令验证**：

```bash
node tests/offline.mjs     # 或 npm run test:offline
```

它会用 `LLM_BASE_URL=http://127.0.0.1:9/v1`（不可达）另起一个服务实例，在浏览器里拦掉所有非本机请求，然后逐项检查。最近一次运行 **10 / 10 通过**（`tests/offline-report.md`）：

| 检查 | 结果 |
|---|---|
| 服务在模型不可达时正常启动（10 节现成课） | ✓ |
| 现成课库离线可用（10 节） | ✓ |
| 构建产物（`web/dist` 3 个文件）没有任何外部 URL | ✓ |
| 首页显示 10 节现成课 | ✓ |
| 10 节现成课全部打开并渲染 | ✓ |
| 8 节带滑块的课，拖动后读数都变化 | ✓ |
| 浏览器外部请求 0 次 | ✓ |
| 控制台/页面报错 0 条 | ✓ |
| 现成课问题不调模型直接返回（25ms） | ✓ |
| 新问题快速失败并给友好提示（562ms，`llm_unreachable`） | ✓ |

具体边界：

- **前端零外部请求**：没有 CDN、外链字体、外链图片（字体用系统字体，KaTeX 随包打包）。
- **现成课库不调模型**：10 节现成课直接读 `server/instant/lessons.json`，毫秒级返回，断网也能用。
- **模型不可达时**：`/api/lesson` 快速失败，返回 `llm_unreachable` 的友好提示「连不上 AI 老师（网络不通）……下面的现成互动课不用联网也能打开」，现成课照常可用。
- **模型可以是本地的**：任何 OpenAI 兼容接口都行，包括本机的 Ollama / llama.cpp / vLLM（`.env` 里 `LLM_BASE_URL=http://localhost:11434/v1`、`LLM_API_KEY=ollama`、`MODEL_ARCHITECT=qwen2.5:7b` 之类）。`/api/health` 的 `llmLocal` 字段会告诉你当前模型是不是在本机。
- **只有三件事需要模型 API**：生成新课、导师对话、小测批改。其余（16 种工具的渲染、10 节现成课、小测批改的确定性部分、契约校验）全部本地完成。
- **Playwright 只用于测试**（devDependency），应用运行不需要；**tunnelmole 只用于手机在外网访问**，本机或同一 Wi-Fi 不需要（`启动开窍.bat` 就不带隧道）。

## 测试

六个脚本，按「越靠前越便宜」排列（左移：能在毫秒级拦下的，不留给后面）：

| 脚本 | 需要模型 | 需要浏览器 | 耗时 | 最近结果 |
|---|---|---|---|---|
| `node tests/contract.mjs` | 否 | 否 | <1s | 22 / 22 |
| `node tests/offline.mjs` | 否（指向不可达地址） | 是 | ~25s | 10 / 10 |
| `node tests/bench.mjs` | 否 | 是 | ~40s | 渲染中位 433ms · 滑块→读数 4ms · 溢出 0 · 小触控 0 |
| `node tests/k12.mjs` | 是 | 是 | ~1min | 15 / 15 |
| `node tests/triage.mjs` | 是 | 是 | ~25s | 6 / 6 |
| `node tests/e2e.mjs` | 是 | 是 | ~3min | 12 / 12 |

`offline.mjs` 自己起一个临时服务实例（端口 8791），其余四个要求服务已经在 8787 跑着（`npm start`）。`npm run verify` = contract + offline（最快的一道门）；`npm test` 跑全部六个。

### `tests/contract.mjs` — 契约检查（无模型、无浏览器）

```bash
node tests/contract.mjs
```

对现成课库和已存会话里的每一份 spec 做确定性检查：meta 完整且学科带学段 · `solution.answer` 非空 · 讲解 2–8 步 · 工具在 16 种内 · 数值工具至少有 1 个控件 · 控件 ≤4 且 min<max · `derived` 不覆盖控件 · 读数表达式可算且**随滑块变化** · 小测为合法单选 · `predict` 选项合法 · 导师开场白非空 · 无占位文本。输出 `tests/contract-report.md` / `.json`。

### `tests/k12.mjs` — K12 覆盖测试

```bash
node tests/k12.mjs
ONLY=k12-g3-rectangle node tests/k12.mjs
NO_UI=1 node tests/k12.mjs
```

15 道真实题目，覆盖小学（一至六年级）和初中（初一至初三）、8 个学科（数学、语文、英语、物理、化学、生物、历史、地理）。每题走完整链路：生成 → 契约断言 → 390px 手机视口检查（无横向溢出、触控区域 ≥36px、正文字号 ≥14px、控制台 0 报错）。输出 `tests/k12-report.md` / `.json`。详见 [docs/K12.md](docs/K12.md)。

### `tests/bench.mjs` — 视觉与交互基准

```bash
node tests/bench.mjs
LIMIT=10 node tests/bench.mjs
```

对现成课和已存会话逐节测量：打开到互动图出现的时间、互动图 DOM 节点数、拖动滑块到读数变化的时间、390px 下的溢出/触控/字号。每次运行往 `tests/bench-history.json` 追加一行，`tests/bench-report.md` 里有历史表。

### `tests/e2e.mjs`

```bash
node tests/e2e.mjs                      # 全部案例
ONLY=physics-lever node tests/e2e.mjs   # 只跑指定案例（逗号分隔）
NO_UI=1 node tests/e2e.mjs              # 只走 API，不开浏览器
CONCURRENCY=1 node tests/e2e.mjs        # 并发数（默认 3）
BASE=http://localhost:8787 node tests/e2e.mjs
```

案例定义在 `tests/cases.mjs`（12 个跨学科输入，含一个图片输入）。脚本通过真实 API 生成课程，再用 Playwright 驱动真实界面，输出 `tests/report.json`、`tests/report.md` 和 `tests/shots/*.png`。

每个案例检查：API 断言（`kind=lesson`、工具在 16 种之内、`verification=verified`、`solution.answer` 非空、`solution.steps >= 2`）+ UI 交互（`.vf` 渲染、拖动滑块后读数变化、小测全对、导师有回复、390px 无横向溢出、控制台 0 报错）。

最近一次完整运行（2026-12-28，并发 3，总用时 172s）：**12 / 12 通过**。其中 11 个命中现成课/缓存（毫秒级），图片输入那题真实生成 17.8s。

### `tests/triage.mjs`

```bash
node tests/triage.mjs
```

检查四件事：对着墙拍的照片 → `none` 且够快；纯寒暄 → `none`；一整页作业 → `homework` 且逐题判定（能找出错的那道）；界面上这两类结果都显示正确。输出 `tests/triage-report.json`。最近一次运行 6 / 6 通过。

### 手工冒烟

```bash
curl http://localhost:8787/api/health      # 看模型配置、现成课数量
curl http://localhost:8787/api/selftest    # 用一次最小调用测模型可达性
curl http://localhost:8787/api/library     # 看现成课列表
```

## 已知局限

诚实列在这里，不粉饰：

1. **工具是固定的 16 种。** 表达不了的题型只能退到 `text_steps`，或者被硬凑进某个工具里（比如需要连续动画的物理过程、三维几何、多步骤交互实验）。这是"用表达力换确定性和速度"的直接代价。
2. **校验只查结构和表达式可算，不查教学正确性。** `validateAndBuild` 不验算答案对不对、不检查公式是否成立、不做独立复核、不跑浏览器。唯一的数值自检是 `answerNearMiss`：答案里 ≥10 的整数若与某个读数相差 10% 以内却不相等，第三条校验项会标 ✗ 并写明「答案里的 X 与读数 Y 不一致」——它是启发式，不是验算。
3. **模型偶发算错。** 多步几何/代数题尤其明显。`derived` 中间量能减少心算错误，但不能消除。看到可疑的数字，请自己验算。
4. **导师只能改滑块，不能高亮或播放动画。** 声明式渲染器没有可高亮的元素 id，也没有主动画，所以导师的 `actions` 只有 `setVar` / `setVars` / `calc` 三种（提示词里已去掉 `focus` / `play`）。
5. **小测只有单选。** 0–3 道 `mcq`（校验上限 4 道），可选，没有填空题、计算输入题、说理题，也没有"我的想法"推理点评（`grade` 接口收 `reasonings` 但服务端忽略）。
6. **没有用户系统。** 单机单用户，所有记录在 `data/sessions/*.json`，删了就是删了。没有登录、没有多设备同步、没有权限控制。
7. **图片输入依赖视觉模型。** 客户端预检只能拦住"太小/太暗/几乎纯色"，拍歪、反光、字迹模糊仍然要靠模型判断，判错时会给出 `none` 或读错数字。
8. **缓存按文本精确匹配。** 同一道题换个说法会重新生成，不会命中缓存。
9. **现成课库只有 10 节**，靠正则匹配，覆盖面窄；命中不了就走模型。
10. **生成延迟 6–16 秒**（实测中位 11.5s）。校验失败重试会更慢——`reasoning_effort=low` 会多出约 1400 个 reasoning token，单次从 7.4s 变成 15.3s。
11. **没有并发保护、限流和队列。** 缓存是单进程内存 Map，多开进程不共享。

## 目录结构

```
server/
  index.mjs              Express 入口：API + 静态托管 + 缓存 + 手机可达地址
  llm.mjs                OpenAI 兼容客户端（fetch，无 SDK）：chat / chatJson / chatStream，.env 加载
  prompts.mjs            全部提示词：plannerMessages（v5 主提示词）、tutorMessages、homeworkMessages、triageMessages
  library.mjs            现成课库匹配（规范化文本 + 正则规则）
  instant/lessons.json   10 节现成课（spec + verification）
  relay.mjs              手机扫码拍照：一次性 token、SSE 推送、二维码
  errors.mjs             对外错误映射（provider 原文不进浏览器）
  store.mjs              会话存储：data/sessions/<id>.json
  pipeline/
    planner.mjs          v5 核心：一次调用 + validateAndBuild + 重试 1 次
    tutor.mjs            导师：流式回复 + actions + calc 两轮 + rebuild
    assess.mjs           小测：确定性 mcq 批改与汇总
    triage.mjs           quickTriage（本地）+ checkHomework（逐题检查）
web/src/
  App.jsx                状态机：首页 / 生成中 / 课程 / 作业检查，hash 路由
  api.js                 前端 API 封装（NDJSON 流读取、图片压缩到 1280px）
  components/
    HomeView.jsx         输入、图片、形象化开关
    Sidebar.jsx          左侧「记录」栏（课程列表，可收起）
    GenerationView.jsx   生成中三步进度
    LessonView.jsx       课程页布局（左：互动图 + 讲解卡；右：导师追问栏）
    SolutionCard.jsx     讲解与答案卡
    VisualExperience.jsx 16 种工具的 React/SVG 渲染器 + 滑块 + 读数
    TutorPanel.jsx       问老师面板（流式）
    QuizOverlay.jsx      全屏小测与结果回顾
    HomeworkView.jsx     作业检查结果
    RelayModal.jsx / RelayPage.jsx  手机扫码拍照（电脑端 / 手机端）
    VerificationBadge.jsx 校验徽章
  lib/
    expr.js              安全表达式求值（与 planner 的 EXPR_FUNCS 保持一致）
    image-quality.js     照片质量预检
tests/
  e2e.mjs / cases.mjs    端到端（12 个跨学科案例，API 断言 + 浏览器交互）
  triage.mjs             分诊与作业检查
  fixtures/ shots/       测试图片与截图
tools/
  tunnel.mjs             公网隧道（tunnelmole），写 data/tunnel-url.txt
docs/
  DESIGN.md              设计决策与第一性原理（含 v5 第 10 节）
```
