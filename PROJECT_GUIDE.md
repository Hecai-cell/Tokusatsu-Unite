# PROJECT_GUIDE — Tokusatsu Unite + 终端（electron-wallpaper-ai）

> 面向「多个 agent 协作修改」的共享入口文档。所有路径均以项目根目录 `electron-wallpaper-ai/` 为基准。
> 本文档刻意保持**开放与可更新**：稳定部分写清约定，演进部分只给方向，不锁死细节。改动大方向时请同步更新本文。

---

## 1. 项目是什么

一个 **Electron 桌面应用**，把 AI 聊天助手做成「可交互的动态壁纸」，正朝「**独立 AI 可对话壁纸 + 终端（pet）**」演进。

核心能力链路：

```
日语角色 AI 对话 → 中文界面翻译 → 日语语音（IndexTTS 克隆音色）→ 全屏字幕
        └── 扩展能力：记忆 / 日程 / 心情 / 联网搜索 / 打开网页 / 图片上传
```

- **桌面表现层**（Electron 壳）负责窗口、字幕、语音、动画、交互。
- **AI 链路层**（纯 Node `core/`）负责对话、记忆、工具调用，零 Electron 依赖，可独立复用。
- **本地 AI 服务层**（Python 子进程 `ai-services/`）负责 ASR / TTS / BERT 推理（LLM 改为云端或用户自备的本地 OpenAI 兼容服务，见第 11 节）。

---

## 2. 技术栈

| 层 | 技术 | 说明 |
|----|------|------|
| 壳 | Electron 28 + Node 22 | `contextIsolation: true`，主进程负责窗口/IPC/服务管理 |
| AI 链路 | 纯 Node（`core/`） | 不 import Electron，可独立测试，未来可复用为插件 / MCP |
| 网络 | axios（唯一生产依赖） | LLM、TTS、搜索、服务健康检查 |
| 本地 AI 服务 | Python 子进程 | 由 `service-manager` 拉起 |
| 构建 | electron-builder | nsis / portable |

本地 AI 服务（`ai-services/`，体积大，只读）：
- `IndexTTS-Bundle/` — IndexTTS 语音克隆（端口 9005）
- `full-hub/` — SenseVoice ASR + Silero VAD（端口 1000）+ BERT（端口 6007）
- ~~`llama-server/`~~ 与 ~~`models/llm/`~~ 已移除：内置本地 LLM（llama.cpp + DeepSeek-R1 gguf）原是测试用，现由 `llm.local.api_url` 指向用户自备的 OpenAI 兼容服务（Ollama / LM Studio / llama.cpp 等）。

---

## 3. 目录结构（三层分离）

```
electron-wallpaper-ai/
├── main/                     # 主进程（桌面表现层）
│   ├── index.js              # 入口：生命周期、IPC 注册、托盘、globalShortcut 状态机
│   ├── windows.js            # 五窗口管理 + 崩溃自愈
│   ├── dev-watcher.js        # 开发热重载
│   ├── ipc/                  # ai / character / features / services 四组 IPC
│   ├── services/             # config-manager / service-manager / tts-service
│   └── utils/path-resolver.js
├── core/                     # AI 链路（纯逻辑层，不 import Electron）
│   ├── llm-client.js         # LLM 客户端（流式/非流式、OpenAI 兼容、URL 自动补 /v1）
│   ├── ai-orchestrator.js    # 编排：工具循环、记忆注入、日语校验、TTS 文本清理、视觉消息
│   ├── memory-store.js / memory-extractor.js   # 记忆存取与提取
│   ├── context-compressor.js # 上下文压缩
│   ├── mood-engine.js        # 心情系统
│   ├── schedule.js           # 日程
│   ├── web-search.js         # 联网搜索（DDG HTML/Lite + Bing）
│   └── index.js              # 统一导出
├── preload/                  # 五窗口各自的 contextBridge 桥接
├── renderer/                 # 五个渲染进程
│   ├── settings/             # 控制台（设置面板，启动即打开）
│   ├── wallpaper/            # 壁纸窗口（fullscreen/windowed/pet 三模式共用 + TTS 播放）
│   ├── overlay/              # 全屏透明覆盖层（字幕 + 录音状态 + 关键词特效）
│   ├── chat/                 # 聊天弹窗（Q 键开关，保留历史）
│   └── asr/                  # 隐藏 1x1 窗口（只跑 ASR，隔离音频崩溃）
├── shared/                   # events.js（IPC 通道常量）+ default-config.json
├── ai-services/              # 本地 Python 服务 + 模型权重（只读）
└── resources/                # 图标、参考音频、说话人模型、壁纸图
```

---

## 4. 五窗口架构与数据流

| 窗口 | 职责 | 特殊点 |
|------|------|--------|
| settings | 控制台，启动打开 | 多页面：服务/角色/TTS/LLM/壁纸/小屏字幕/动画/功能、项目说明书（内嵌动画、章节跳转和文字版） |
| wallpaper | 壁纸+终端，三模式共用 | 承载 TTS 播放；`backgroundThrottling:false` |
| overlay | 全屏字幕+录音指示 | `focusable:false`+鼠标穿透，**不采集音频**（否则渲染进程崩） |
| chat | 聊天弹窗 | Q 键开关、置顶小窗 |
| asr | 隐藏 1x1 | 只跑 ASR，隔离音频崩溃风险 |

**键盘**：T（按住说话 PTT）/ Q（聊天窗）/ Esc 全部由 `main/index.js` 的 `globalShortcut` 状态机动态注册，任何模式都响应。**不要**依赖窗口焦点或 `before-input-event`。

**主数据流**：

```
用户输入(聊天窗/ASR) → preload → main(ai.ipc) → core/ai-orchestrator
   → llm-client → LLM → 流式 chunk 广播 → overlay(字幕) + chat(气泡)
   → 翻译(targetLanguage=zh) → 界面字幕替换
   → cleanTextForTTS → tts-service(本地 IndexTTS / 云端 TTS) → wallpaper 播放
```

**事件**：所有 IPC 通道名集中在 `shared/events.js`，改通道必须先改这里。

**配置**：整份 `config` 存于 `shared/default-config.json`，渲染层 `collectXxxValues → configManager.save()` 整份写盘 → 广播 `CONFIG_UPDATED`。

---

## 5. 核心模块职责速查

| 文件 | 职责 |
|------|------|
| `core/llm-client.js` | LLM 请求；`_chatUrl` 根地址自动补 `/v1`；`_resolve()` 本地/云端选择（含静默回退） |
| `core/ai-orchestrator.js` | 工具循环、记忆注入、`_ensureJapanese` 日语输出校验、`cleanTextForTTS` 清理、视觉消息构造 |
| `core/memory-store.js` + `memory-extractor.js` | 长期记忆的存取与自动提取 |
| `core/web-search.js` | 联网搜索，多源多试 |
| `main/services/tts-service.js` | 本地 IndexTTS 合成（长文本分段 + WAV 拼接）；云端 TTS：OpenAI 兼容（SiliconFlow 等）、火山引擎 Seed TTS 3.0、阿里云 NLS（AK/SK 自动换 Token） |
| `main/services/config-manager.js` | 整份配置读写 |
| `main/services/service-manager.js` | 本地 Python 服务生命周期 + 健康检查 |
| `main/windows.js` | 五窗口创建、模式切换、崩溃自愈 |

---

## 6. 当前状态

**已完成 / 可用**：
- 五窗口架构 + 全局快捷键状态机 + 崩溃自愈
- LLM 本地/云端切换 + 手动输入模型 + 保存按钮（本地 = 用户自备的 OpenAI 兼容服务，见第 11 节）
- 云端 URL 自动补 `/v1`（`llm-client.js` `_chatUrl`）
- 图片上传 → OpenAI 视觉消息格式 → 云端视觉模型识别
- TTS：音色克隆 + 长文本分段合成 + 表情符号清理
- 日语角色：persona 传 API + 记忆不干扰语言 + `_ensureJapanese` 输出校验
- 联网搜索多源多试
- 字幕自动压缩字号 + 行距/字号上下限可视化滑块
- 功能开关面板（记忆/日程/心情/搜索/网页/图片/TTS/翻译）

**已知遗留（待拍板）**：
- `llm-client.js` `_resolve()` 存在「cloud.api_url 为空时静默回退 local」，易被误解为「写死本地」。
- 推理模型（如 DeepSeek-R1 类）非流式 + 全程无 chunk，界面会长时间「...」；本地模型是否有视觉能力取决于用户接入的模型。

---

## 7. 未来方向（开放规划）

> 以下是方向性规划，不锁死实现细节，随时按优先级调整。

1. **终端模式（pet）落地**：`windows.js` 已有 `PET_SIZE` 占位与三模式骨架，缺形象、交互、动作。
2. **表情 / 动作系统**：`keywordAnimations`（开心/生气/难过→特效）可扩展为终端动作；`mood-engine` 可驱动表现。
3. **视觉能力**：本地模型是否有视觉取决于用户接入的模型，可选云端视觉模型或本地多模态服务。
4. **DSH 插件化**（中长期）：把 `core/` 的 AI 链路抽成可被 DSH 平台调用的插件 / MCP server，实现「同一套 AI 逻辑，多端复用」。`core/` 已刻意保持零 Electron 依赖，为这一步预留。
5. **稳定性收尾**：静默回退显式化、推理模型无反馈问题、长文本 TTS 与日语校验实测回环。
6. **打包分发**：验证 portable 打包与资源收录。

> 新增方向时，请在此处追加一行并注明大致边界，不要删除历史条目。

---

## 8. 给协作 agent 的约定（必须遵守）

- **分层铁律**：`core/` 不 import Electron；桌面表现层逻辑放 `main/` 或 `renderer/`；AI 逻辑不写进窗口。
- **改 IPC 先改 `shared/events.js`**；改配置先改 `shared/default-config.json`。
- **不要动 `ai-services/` 模型权重与 `node_modules`**，只读。
- **overlay 窗口禁止做音频采集**（会 0xC0000005 崩溃并字幕死循环）。
- **改 renderer 代码后需「重启应用」**才生效。
- **中文注释**；日志前缀 `[模块名]`；风格跟随现有文件（class 写法）。

---

## 9. 如何扩展一个功能 / 插件（标准路径）

1. **纯 AI 能力**（无 UI）：在 `core/` 新建模块 → 在 `core/index.js` 导出 → 在 `main/ipc/` 加对应 handler → 在 `shared/events.js` 加通道 → 按需在 `features.ipc.js` 暴露给渲染层。
2. **有 UI 的能力**：在 `renderer/` 对应窗口加界面 → 在对应 `preload` 加桥接 → 在 `shared/events.js` 加通道 → 在 `main/ipc/` 加 handler。
3. **新配置项**：`shared/default-config.json` 加默认值 → 设置页加控件 → `settings.js` 加回填/收集 → 需要时通知其他窗口（`CONFIG_UPDATED`）。
4. **新窗口**：`main/windows.js` 加创建函数 → `main/index.js` 注册 lifecycle + hotkeys → 新增对应 `renderer/` 与 `preload`。

> 未来做 DSH 插件化时，目标是把第 1 步的 `core/` 模块以插件协议对外暴露，桌面壳只作为其中一个宿主。

---

## 10. 维护与可更新性要点

- **单一事实源**：事件名 → `shared/events.js`；默认配置 → `shared/default-config.json`；核心导出 → `core/index.js`。避免散落魔法字符串。
- **最小改动原则**：新增功能优先扩展既有模块，避免无谓抽象；三行相似代码优于过早抽象。
- **可观测**：关键路径保留 `console.log('[模块] ...')` 与错误日志，便于定位（已有 `boot-log.txt` 与各服务日志）。
- **版本与迁移**：配置结构变更时，在 `config-manager` 做兼容合并，避免老配置文件导致启动失败。
- **云端 TTS 地址**：`cloudApiUrl` 允许只填域名（如 `voice.cn-beijing.volces.com`），`tts-service.js` 会自动补 `https://` 并去尾部斜杠；设置页保存时也会规范化。模型名同理（火山引擎自动统一为 `doubao-seed-tts-3.0`）。
- **文档同步**：改动架构或新增能力时，回来更新本文件对应小节。

---

## 11. 本地 LLM 迁移与改装说明（给后续使用 / 改装此项目的人）

**背景**：项目原本内置一个本地 LLM（`ai-services/llama-server/` 的 llama.cpp 二进制 + `ai-services/models/llm/` 的 DeepSeek-R1 gguf，约 5GB），仅用于测试。现已删除该内置模型，**本地/云端 LLM 的切换功能完整保留**——「本地 LLM」现在指向你自己部署的 OpenAI 兼容服务，而非内置模型。

**怎么接入你自己的本地 LLM**（三种常见方式，任选其一）：

| 方式 | 服务地址（填到 `llm.local.api_url`） | 说明 |
|------|-----------------------------------|------|
| Ollama | `http://127.0.0.1:11434/v1` | 最省事，装好 `ollama serve` 后 `ollama pull <模型>` |
| LM Studio | `http://127.0.0.1:1234/v1` | 图形界面，Server 页一键起服务，Model 名用 API 页显示的名字 |
| llama.cpp / 其他 | 自定端口，如 `http://127.0.0.1:8080/v1` | 需服务开启 OpenAI 兼容 + SSE 流式 |

- 在「设置 → LLM 配置」选「本地 LLM」，填 API 地址 → 点「获取模型」列出可用模型，或直接手填模型名。
- API Key 本机服务通常留空；云端服务填对应 Key。
- `core/llm-client.js` 的 `_chatUrl()` 会自动补 `/v1`，所以地址填根域名或带 `/v1` 都行。

**涉及本地 LLM 的关键位置**（改装时从这里入手）：
- `shared/default-config.json` → `llm.active / llm.local / llm.cloud`：切换与配置的单一事实源。
- `core/llm-client.js` → `_resolve()` / `chatStream()`：本地/云端选择与流式解析。
- `renderer/settings/` → LLM 配置页：`index.html`（界面）+ `settings.js`（回填/收集/测试/拉取模型）。
- `main/services/service-manager.js`：已不再拉起 LLM 子进程（内置模型删除后，ASR/TTS/BERT 仍由它管理）。

**注意**：`llm.local.api_url` 默认值为空，首次使用需自行填写；空值且切到「本地」时，对话会报「LLM 配置缺失：api_url 未设置」。
