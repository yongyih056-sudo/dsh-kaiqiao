# 开窍 KaiQiao

在 DSH 左侧边栏固定「开窍」入口，点击后在主区域用原生 React 面板打开开窍互动课。

当前版本 1.1.4，要求 DSH `^0.4.0-rc.1`（`engines.dsh`）。

- 输入题目、概念或照片，生成可拖动的互动课。
- 互动演示：一次依次平滑扫过所有可调变量，在每个极值短暂停留后回到起始值并自动结束；支持暂停/继续，手动拖动、重置或导师改值会停止演示。
- 课程生成、导师对话、小测批改使用 DSH 当前配置的默认模型（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 API Key。每次请求读取 live selection，切换默认模型后下一次请求即生效；`MODELS`、`/api/kaiqiao/health` 的 `models`/`llmLocal` 也按当前 selection 计算。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`，不占用 8787 端口。
- 手机传图：可使用 DSH 的 `dsh-webui-mobile` 插件在输入栏直接传图；开窍面板内也支持原生相册/拍照选择。
- 启动去重只作用于 `instant === true` 或带明确 `templateId` 的现成课；仅标题相同的用户自建课程不会被复用或删除。
- 输入边界：`hint` ≤ 500 字；`varValues` 只允许当前课程 `contract.vars` 的 id 且值为有限数字；小测 `answers` 只允许题目 id（单值 ≤ 2000 字、总量 ≤ 32KB）；`learnerId` ≤ 64 字。非法输入返回 400。`alt`/`previousSpec` 已不再使用并被忽略。
- 取消/超时：DSH 调用带插件侧 `timeoutMs` 与 `AbortSignal`；`/lesson`、`/ask` 与工具在创建/保存前检查取消；DELETE 会中止并等待在途请求（默认最多 3 秒，可用 `KAIQIAO_DELETE_WAIT_MS` 调整），并用删除墓碑阻止已删会话被迟到的保存复活（`store.saveSession` 也会拒绝已删 id）；非流式 `/ask` 同样传取消信号。
- 自检：`POST /api/kaiqiao/selftest`，默认关闭；`KAIQIAO_SELFTEST=1` 开启后全局 10 秒最多一次。旧 `GET` 已移除。
- 打包：`files` 只包含运行时路径（`index.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs/DETAIL.md`、`app/server/**`）；`.npmignore` 兜底排除 `.env`、`data` 与旧版 standalone 文件。
- 题目照片依赖 DSH 附件服务；当前 `attachments` 为必需注入。
