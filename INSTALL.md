# Tokusatsu Unite 安装指南

> **一句话流程**：装主程序 →（可选）从**网盘**下载 AI-Full 14 卷 → 双击 `download-ai-services.bat` 自动解压 → 重启。

---

## 🚀 快速开始（三步）

### 1. 装主程序

- **安装版**：双击 `Tokusatsu Unite Setup 1.0.0.exe`，按向导安装，桌面自动生成快捷方式
- **便携版**：双击 `Tokusatsu Unite 1.0.0.exe`，免安装直接运行，可放 U 盘

> 首次运行 Windows SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」（未做代码签名）。

### 2. （可选）下载 AI 语音服务分卷

只有要用**语音识别 / 语音合成 / 心情分类**才需要这一步。**AI-Full 完整版共 14 卷，约 25GB**。由于体积太大，**不通过 GitHub 仓库 / Releases 分发**，统一从**网盘**完整下载：

```
TokusatsuUnite-AI-Full-1.0.0.7z.001 ~ .013   各 1900.0 MB
TokusatsuUnite-AI-Full-1.0.0.7z.014         1001.8 MB
```

| 版本 | 分卷 | 总大小 | 适用场景 |
|---|---|---|---|
| **完整版 Full** | 14 卷（`.001` ~ `.014`） | 约 25 GB | 需 NVIDIA 独显，GPU 加速 TTS / ASR |

> 📥 **夸克网盘下载（分享目录：`github-release`，含 AI-Full 14 卷、主程序安装包、脚本与文档）**
> 链接：https://pan.quark.cn/s/3b3fecd5d61c?pwd=e3PG
> 提取码：`e3PG`
> 若链接失效，请到作者 B 站主页（喝彩の尘解说，UID `397072016`）置顶动态或本仓库 Releases 页说明查看最新链接。
>
> ⚠️ 14 个分卷必须**全部下载到同一文件夹**，缺任何一卷都无法解压。
> ℹ️ 仅提供 Full 版（含 CUDA）；当前 torch 为 CUDA 版，单独删库无法做成可用的纯 CPU 版，故不提供 CPU 轻量版。

### 3. 双击 `download-ai-services.bat` 解压（推荐）

1. 安装 Python 3.8+（[python.org/downloads](https://www.python.org/downloads/)，勾选 **Add Python to PATH**）
2. 双击 `download-ai-services.bat`（与分卷放在一起，或把分卷放在同目录的 `AI-Full/` 子目录）
3. 按提示：选「本地解压」→ 确认分卷文件夹（脚本已自动探测 `AI-Full` 子目录，直接回车即可）
4. 脚本自动合并分卷、解压到 `%APPDATA%\tokusatsu-unite\ai-services\` 并校验 4 个关键文件

**重启应用**即可。壁纸 / 变身 / 字幕 / 心情等界面功能**无需第 2、3 步**，开箱即用。

---

## 📦 项目大小与所需环境

| 组件 | 大小 | 获取方式 | 说明 |
|---|---|---|---|
| 安装版 `Tokusatsu Unite Setup 1.0.0.exe` | 约 360 MB | GitHub Releases | 含全部界面功能，开箱即用 |
| 便携版 `Tokusatsu Unite 1.0.0.exe` | 约 352 MB | GitHub Releases | 免安装，可放 U 盘 |
| 部署脚本 / 文档 | < 1 MB | GitHub Releases + 仓库 | `download-ai-services.py/.bat`、README、INSTALL、CHANGELOG |
| AI 服务包 · 完整版（Full） | 约 25 GB / 14 卷 | **网盘**（不上传 GitHub） | 含 CUDA，需 NVIDIA 独显 GPU 加速 |

| 环境项 | 要求 |
|---|---|
| 操作系统 | Windows 10 / 11（x64） |
| 主程序 | 无额外依赖（Electron 内置 Node.js） |
| AI 对话（LLM） | 云端 API（或自备 Ollama / LM Studio / llama.cpp） |
| AI 语音（可选） | 部署脚本需 Python 3.8+；手动解压只需 7-Zip |
| 显卡（可选） | AI 语音需 NVIDIA 独显（GPU 加速）；仅界面功能无需显卡 |
| 磁盘空间 | 主程序约 0.4 GB；AI 语音另需约 25 GB（解压时再预留约 25 GB 临时空间，建议 50 GB 以上） |

---

## 🔗 GitHub 仓库 / Releases / 网盘 的分工

| 内容 | 位置 | 说明 |
|---|---|---|
| 源代码 + 默认资料 | GitHub 仓库（根目录） | 不含 `ai-services/`、`github-release/`、安装包、AI 分卷、用户上传内容 |
| 安装包 + 部署脚本 + 文档 | GitHub Releases | 两个 exe、`download-ai-services.py/.bat`、README / INSTALL / CHANGELOG |
| AI-Full 本地 AI 服务包 | **网盘** | 14 卷约 25GB，GitHub 不托管 |

---

## 🤖 启用 AI 功能（可选）

### 云端大语言模型（LLM）

打开「设置 → LLM 配置」，填写 **API 地址** 与 **API Key**。支持 dmxapi、Ollama、LM Studio 等任意 OpenAI 兼容接口。

### 本地语音服务（ASR / TTS / BERT）

语音识别、语音合成、心情分类依赖本地 AI 服务包，分卷信息见上文「快速开始第 2 步」。

**推荐：一键脚本** —— 见「快速开始第 3 步」。

**备选：手动解压（无需 Python，需 7-Zip）**

1. 把 14 个分卷下载到**同一文件夹**
2. 用 7-Zip 解压 `.001`（自动合并全部分卷），得到 `ai-services\`
3. 把整个 `ai-services\` 放到**任意位置**（默认 `%APPDATA%\tokusatsu-unite\`，也可如 `D:\ai-services`）
4. 打开「设置 → AI 服务」点「选择 AI 服务目录」，指向该 `ai-services\` 文件夹
5. 重启应用

### 自建在线下载（可选）

脚本也支持 `--base-url` 从任意直链逐卷下载；可自行把 14 卷放到自己的服务器、对象存储或可直链网盘（文件名需保持一致）：

```bash
python download-ai-services.py --flavor full --base-url https://你的域名/ai-services/
```

> 官方 GitHub 仓库 / Releases **不托管** AI-Full 分卷，请勿把 `--base-url` 指向本项目 Releases；需要在线直链分发时请自备存储。

> 记不住位置？「设置 → AI 服务」页会显示当前 AI 服务目录，点「打开目录」直接定位，点「选择目录」可随时更改。放置到位并重启后，黄色提示条消失，即可一键启动本地服务。

---

## ❓ 常见问题

**Q：GitHub Releases 里为什么没有 AI 服务包？**
AI-Full 共 14 卷约 25GB，超出 GitHub 的单文件与仓库分发限制，因此统一通过**网盘**完整提供（链接见上文与仓库 README）；Releases 只放两个主程序安装包、部署脚本和文档。

**Q：AI 服务页一直提示缺失？**
确认已在「AI 服务」页点「选择 AI 服务目录」指向你解压出的 `ai-services\` 文件夹，且其中包含 `env`、`full-hub`、`IndexTTS-Bundle` 三个文件夹，然后重启应用。

**Q：解压失败 / 校验不通过？**
通常是分卷没下全或某一卷损坏。确认 14 个分卷（`.001` ~ `.014`）都在同一文件夹且大小与网盘一致，然后重新解压。

**Q：AI 服务需要什么显卡？**
AI 语音（TTS / ASR / BERT）需 NVIDIA 独显（GPU 加速）才能运行；仅壁纸、变身、字幕、心情等界面功能无需显卡。

**Q：下载脚本报「未检测到 Python」？**
安装 Python 3.8+ 时勾选「Add Python to PATH」，或改用「备选：手动解压」，效果相同。

**Q：LLM 报连接失败？**
检查 API 地址是否可访问、Key 是否正确；本机 Ollama / LM Studio 需先启动对应服务。
