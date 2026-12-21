# Tokusatsu Unite

> 可交互的桌面壁纸 AI 助手 —— 内置「艾克斯奥特曼（ウルトラマンエックス）」日语 AI 角色，陪你聊天、变身、守护桌面。

[![License](https://img.shields.io/badge/License-MIT-green.svg)](#license)
[![Electron](https://img.shields.io/badge/Electron-28-47848F.svg)](https://www.electronjs.org/)
[![AI-Made](https://img.shields.io/badge/AI%20Made-🤖-blueviolet.svg)](#开源声明)

项目原名 `AI 聊天壁纸`，现已正式更名为 **Tokusatsu Unite**（特摄 · 融合，呼应艾克斯奥特曼的「ユナイト / Unite（融合）」主题）。

---

## 📖 简介

Tokusatsu Unite 是一款运行在 Windows 桌面的可交互壁纸应用。它将静态壁纸升级为「会说话的伙伴」：桌面壁纸里住着一位说日语的艾克斯奥特曼 AI，可以与你对话、回应你的心情，甚至在你喊出变身台词时播放音效与动画、切换形态。

| 项目信息 | 内容 |
|---|---|
| 项目定位 | 开源桌面壁纸 AI 助手（个人项目） |
| 技术栈 | Electron 28 + Node.js（AI 链路）+ Python（本地 AI 服务） |
| 参考项目 | [my-neuro](https://github.com/morettt/my-neuro)（见[鸣谢](#-鸣谢)） |
| 制作方式 | AI 辅助制作（见[开源声明](#-开源声明)） |
| 维护状态 | 作者做完后不再维护，欢迎 Fork / 修改（见[License](#-license)） |

---

## ✨ 功能特性

### 🖼️ 壁纸与显示
- **三种壁纸模式**：全屏壁纸 / 小窗 / 终端（宠物形象）
- **壁纸库**：可添加 / 删除，单选运行，横向滚轮窗口，默认壁纸 `x.png` 不可删除
- **终端第二形态**：终端模式触发变身展开第二形态（图一底图 + 图二屏幕层），3 分钟无变身请求自动恢复第一形态

### 🦸 变身系统
- **11 个变身台本**：变身、超越艾克斯、扎纳帝姆光线、贝塔火花装甲、混合装甲、哥莫拉装甲、艾雷王装甲、终极赛罗装甲、贝蒙斯坦装甲、麦克斯银河、芝顿装甲
- 聊天中说关键词即可触发变身，支持手动预览
- **变身动画库（视频）**：仅全屏模式播放；小窗 / 终端模式不生效
- **变身音效库**：三模式通用，音频响应亮度联动
- **RGB 变色 + RGB 彩色变幻**（循环流动所有颜色，非固定色）
- **视效**：闪光 / 震动 / 光晕 / 脉冲等
- 音效库与动画库均为固定高度滚轮窗口，可删除，内置默认项 + 一键「恢复默认」

### 🎭 人设系统
- 可添加 / 删除 / 编辑人设，仅选定一个运行
- 默认人设「艾克斯奥特曼」不可删除
- 日语人设（ウルトラマンエックス，与 Xio 特捜隊大空大地一体化），称呼用户为「大地（だいち）」
- 字幕自动中文翻译

### 💬 对话与情感
- **艾克斯奥特曼 AI 对话**：官方人设日语角色，流式回复
- **心情系统**：心情值随对话动态变化，实时显示
- **语音能力**：ASR 语音识别（按键说话）+ TTS 语音合成（声音克隆）

---

## 🏗️ 技术架构（三层）

项目采用清晰的 **三层解耦架构**，AI 能力与 Electron 界面完全分离：

```
┌─────────────────────────────────────────────────────┐
│  第一层：Electron 壳（界面 / 窗口 / 交互）              │
│  main/     主进程：窗口、托盘、IPC、服务管理            │
│  renderer/ 渲染进程：设置页 / 壁纸 / 覆盖层 / 聊天 / ASR │
│  preload/  预加载脚本：安全的 contextBridge 桥接        │
│  shared/   共享事件定义、默认配置                      │
├─────────────────────────────────────────────────────┤
│  第二层：AI 链路（core/，纯 Node，零 Electron 依赖）    │
│  记忆注入 → 上下文压缩 → LLM 流式 → TTS → 翻译         │
│  → 记忆提取 → 心情更新                                 │
├─────────────────────────────────────────────────────┤
│  第三层：本地 AI 服务（userData/ai-services/，Python）│
│  IndexTTS 2.5（TTS 合成，端口 9005）                   │
│  FunASR SenseVoiceSmall（语音识别，端口 1000）          │
│  BERT（心情分类，端口 6007）                           │
└─────────────────────────────────────────────────────┘
```

运行时 Node 依赖极少（仅 `axios`），其余均为本地服务。

---

## 🤖 使用的 AI 模型

本项目所用 AI 模型全部标注如下：

| 能力 | 模型 / 框架 | 说明 | 运行方式 |
|---|---|---|---|
| **大语言模型（LLM）** | OpenAI 兼容 API（云端 dmxapi，或自备 Ollama / LM Studio / llama.cpp） | 对话、翻译、变身关键词判断 | 云端 / 本机 API，**不内置** |
| **语音合成（TTS）** | [IndexTTS 2.5](https://github.com/index-tts/index-tts)（bilibili 开源） | 零样本声音克隆，checkpoints 含 `gpt.pth` / `s2mel.pth` / `codec.pth` / `qwen0.6bemo4-merge` / `w2v-bert-2.0` / `ct-punc` / `fsmn-vad` | 本地 Python 服务，端口 9005 |
| **语音识别（ASR）** | [FunASR](https://github.com/modelscope/FunASR) + `iic/SenseVoiceSmall`（阿里达摩院） | 多语言识别（中日英等 50+ 语言，轻量 500MB） | 本地 Python 服务，端口 1000 |
| **语音活动检测（VAD）** | [silero-vad](https://github.com/snakers4/silero-vad) + fsmn-vad | 静音裁剪 / 说话起止检测 | 随 ASR 服务加载 |
| **标点恢复（Punc）** | `punc_ct-transformer_cn-en` | ASR 结果自动加标点 | 随 ASR 服务加载 |
| **心情分类（Mood）** | BERT 序列分类模型（`transformers`，本地 `bert-hub/`） | 对话情感分析 → 心情值 | 本地 Python 服务，端口 6007 |

> LLM 为云端化设计，不随项目分发；ASR / TTS / BERT 三个本地服务打包为独立分卷压缩包（约 25GB），通过网盘完整提供，详见下文「AI 功能部署」。

---

## 🚀 快速开始（开发）

```bash
npm install
npm start        # 或直接双击「启动AI聊天壁纸.bat」
npm run dev      # 开发模式（渲染进程热重载）
```

运行前请先部署本地 AI 服务（见下节），否则仅界面功能可用、AI 对话与语音不可用。

---

## 📦 发布与获取方式

| 内容 | 位置 | 说明 |
|---|---|---|
| **源代码** | GitHub 仓库（根目录） | `main/`、`core/`、`preload/`、`renderer/`、`shared/`、`resources/`、`tools/`、`docs/` 等，不含安装包与 AI 分卷 |
| **主程序安装包** | GitHub Releases | `Tokusatsu Unite Setup 1.0.0.exe`（约 360MB）、`Tokusatsu Unite 1.0.0.exe`（约 352MB） |
| **部署脚本 / 文档** | GitHub Releases + 仓库 | `download-ai-services.py` / `.bat`、`README.md`、`INSTALL.md`、`CHANGELOG.md`、`LICENSE` |
| **本地 AI 服务包（AI-Full）** | **网盘** | 14 卷约 25GB，**不上传 GitHub 仓库 / Releases**，网盘获取见下文 |

### 打包发布（自行构建）

```bash
npm install
npm run build           # NSIS 安装包（推荐）→ dist/
npm run build:portable  # 便携版（免安装）→ dist/
```

> `github-release/` 仅是**本地发布暂存目录**（安装包、AI-Full 分卷、文档/脚本副本），已整体被 `.gitignore` 忽略，不进入代码仓库；需要自己分发时，把 `dist/` 的 exe 与 `github-release/` 的文档/脚本上传到自己的 Release 或网盘即可。

---

## 🔧 AI 功能部署

- ✅ **纯壁纸功能**（壁纸 / 宠物 / 变身 / 字幕 / 心情）—— 安装后开箱即用
- ⚠️ **AI 对话 / 语音** —— 需要额外部署：

### 大语言模型（LLM）

走云端（dmxapi）或自备本地 OpenAI 兼容服务（Ollama / LM Studio / llama.cpp），在设置页「LLM 配置」填 `api_url` + API Key。

### 本地 AI 服务包（AI-Full，网盘下载）

语音识别（ASR）、语音合成（TTS）、心情分类（BERT）三个本地服务打包为独立分卷压缩包。**完整版 Full 共 14 卷，约 25GB**（含 CUDA，需 NVIDIA 独显做 GPU 加速）：

```
TokusatsuUnite-AI-Full-1.0.0.7z.001 ~ .013   各 1900.0 MB
TokusatsuUnite-AI-Full-1.0.0.7z.014         1001.8 MB
```

> ⚠️ **AI-Full 不通过 GitHub 分发**：体积远超 GitHub 单文件 100MB 与常规仓库容量，所以仓库和 Releases 里都没有这些分卷。请从**网盘**下载完整 14 卷（缺任何一卷都无法解压）。
>
> 📥 **夸克网盘下载（分享目录：`github-release`，含 AI-Full 14 卷、主程序安装包、脚本与文档）**
> 链接：https://pan.quark.cn/s/3b3fecd5d61c?pwd=e3PG
> 提取码：`e3PG`
> 若链接失效，请到作者 B 站主页（喝彩の尘解说，UID `397072016`）置顶动态或本仓库 Releases 页说明查看最新链接。
>
> ℹ️ 仅提供 Full 版：当前打包的 torch 为 CUDA 版，单独删 CUDA 运行库无法得到可用的纯 CPU 版，故不再提供 AI-CPU 轻量版。纯壁纸/变身/字幕/心情显示等界面功能不依赖 AI 服务包，开箱即用。

**部署方式一：一键脚本（推荐）** —— 从 Releases 或 `github-release/` 获取 `download-ai-services.py`（附 `download-ai-services.bat` 双击启动）。需要 Python 3.8+（仅标准库）：

1. 把 14 个分卷下载到同一文件夹（与脚本放一起，或放在脚本旁的 `AI-Full/` 子目录）
2. 双击 `download-ai-services.bat` → 选择「本地解压」→ 直接回车使用自动探测到的分卷目录
3. 脚本自动合并、解压到 `%APPDATA%\tokusatsu-unite\ai-services\` 并校验关键文件
4. 重启应用，「AI 服务」页黄色提示条消失即可一键启动本地服务

```bash
# 本地分卷解压（分卷在 D:\downloads 下）
python tools/download-ai-services.py --flavor full --local-dir D:\downloads

# 手动指定解压目标（默认已指向 %APPDATA%\tokusatsu-unite，一般无需指定）
python tools/download-ai-services.py --flavor full --local-dir D:\downloads --target "D:\custom\dir"
```

**部署方式二：手动解压（无需 Python，需 7-Zip）** —— 14 卷放同一文件夹，用 7-Zip 解压 `.001`（自动合并全部分卷）得到 `ai-services/`，放到**任意位置**（如 `D:\ai-services`），然后在「设置 → AI 服务」页点「选择 AI 服务目录」指向该文件夹，重启应用。

**部署方式三：自建在线下载（可选）** —— 脚本支持 `--base-url` 从任意直链逐卷下载（自行把 14 卷放到自己的服务器、对象存储或可直链网盘，文件名保持一致）：

```bash
python tools/download-ai-services.py --flavor full --base-url https://你的域名/ai-services/
```

> 官方 GitHub 仓库 / Releases **不托管** AI-Full 分卷，请勿把 `--base-url` 指向本项目 Releases；需直链下载时请自备存储。
> 主程序会自动检测 AI 服务目录（默认 `%APPDATA%\tokusatsu-unite\ai-services\`）。「AI 服务」页会显示当前目录，可随时点「选择 AI 服务目录」改成你解压的位置，或点「打开目录」快速定位；目录缺失时显示黄色提示条。
> 详细安装与环境说明见 [`INSTALL.md`](INSTALL.md)。

---

## 🎤 参考音源（TTS 声音克隆）

`resources/reference-audio/` 内置艾克斯奥特曼台词音源（`vocal_1~21` + `20.WAV`），并附 `文本.txt` 台词对照表。可在设置页「参考音色」中挑选，作为 IndexTTS / 云端 TTS 的声音克隆音源。

---

## 🙏 鸣谢

本项目参考并借鉴了以下优秀的开源项目与素材，特此鸣谢：

- **[my-neuro](https://github.com/morettt/my-neuro)** —— 本项目的核心架构与交互设计参考了 my-neuro 项目，包括三层架构、本地 AI 服务管理、按需下载模型等思路，在此向作者表示诚挚感谢。
- **变身音源素材** —— 感谢 B 站 UP 主 **斜辉脉脉**（UID：`209534917`）提供的艾克斯奥特曼台词音源，作为本项目 TTS 声音克隆的参考音源。

---

## 📁 目录结构

```
electron-wallpaper-ai/
├── main/              # Electron 主进程（窗口、托盘、IPC、服务管理）
├── renderer/          # 渲染进程（设置页 / 壁纸 / 覆盖层 / 聊天 / ASR）
├── preload/           # 预加载脚本（安全桥接）
├── core/              # AI 链路（纯 Node，零 Electron 依赖）
├── shared/            # 共享事件定义 / 默认配置
├── resources/         # 图标、宠物图、变身音效/视频、参考音源、默认资源
├── ai-services/       # 本地 AI 服务（TTS / ASR / BERT），体积大，走网盘分卷，不入库
├── wallpapers/        # 壁纸库（x.png 为默认壁纸，运行时生成，不入库）
├── tools/             # 部署脚本（AI 服务本地解压 / 在线下载）
├── docs/              # 配置与架构说明图
└── github-release/    # 本地发布暂存（安装包 / AI-Full 分卷 / 文档脚本副本，不入库）
```

---

## 📜 开源声明

- 本项目**使用 AI 辅助制作**（代码、文档、资源整理等部分由 AI 生成或协助完成）。
- 作者**完成本项目后不再维护**，请将其视为「一次性发布」的个人开源项目。
- **允许更改**：欢迎 Fork、修改、二次分发，遵循下方 License 即可。
- 若你对本项目有疑问，可尝试自行阅读源码或向 AI 助手提问；作者不承诺提供技术支持。

---

## ©️ License

本项目采用 [MIT License](LICENSE) 开源，允许自由使用、复制、修改、合并、发布、分发、再许可及销售副本，唯一要求是保留原作者的版权声明与许可声明。

---

## 👤 作者

- B 站：[喝彩の尘解说](https://space.bilibili.com/397072016)（UID：`397072016`）

---

*Tokusatsu Unite —— 让桌面壁纸活起来。*
