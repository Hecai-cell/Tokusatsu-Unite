# Tokusatsu Unite 安装指南

> **一句话流程**：装主程序 →（可选）GitHub Release / 网盘下载 AI 语音分卷 → 双击 `download-ai-services.bat` 自动解压 → 重启。

---

## 🚀 快速开始（三步）

### 1. 装主程序

- **安装版**：双击 `Tokusatsu Unite Setup 1.0.0.exe`，按向导安装，桌面自动生成快捷方式
- **便携版**：双击 `Tokusatsu Unite 1.0.0.exe`，免安装直接运行，可放 U 盘

> 首次运行 Windows SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」（未做代码签名）。

### 2.（可选）下载 AI 语音服务分卷

只有要用**语音识别 / 语音合成 / 心情分类**才需要这一步。分卷已分好（每个约 1.9GB，符合 GitHub Release 单文件 2GB 上限），可从 **GitHub Release 或网盘**下载：

| 版本 | 分卷 | 总大小 | 适用场景 |
|---|---|---|---|
| **完整版 Full** | 14 卷 | 约 25 GB | 需 NVIDIA 独显，GPU 加速 |

> AI 语音服务需 NVIDIA 独显（GPU 加速）才能运行。

### 3. 双击 `download-ai-services.bat` 解压

1. 安装 Python 3.8+（[python.org/downloads](https://www.python.org/downloads/)，勾选 **Add Python to PATH**）
2. 双击 `download-ai-services.bat`
3. 按提示：选「本地解压」→ 确认分卷文件夹（脚本已自动探测 `AI-Full` 子目录，直接回车即可）
4. 脚本自动合并分卷、解压到 `%APPDATA%\tokusatsu-unite\ai-services\` 并校验

**重启应用**即可。壁纸 / 变身 / 字幕 / 心情等界面功能**无需第 2、3 步**，开箱即用。

---

## 📦 项目大小与所需环境

| 组件 | 大小 | 说明 |
|---|---|---|
| 安装版 `Tokusatsu Unite Setup 1.0.0.exe` | 约 360 MB | 含全部界面功能，开箱即用 |
| 便携版 `Tokusatsu Unite 1.0.0.exe` | 约 352 MB | 免安装，可放 U 盘 |
| AI 服务包 · 完整版（Full） | 约 25 GB / 14 卷 | 含 CUDA，需 NVIDIA 独显 GPU 加速 |

| 环境项 | 要求 |
|---|---|
| 操作系统 | Windows 10 / 11（x64） |
| 主程序 | 无额外依赖（Electron 内置 Node.js） |
| AI 对话（LLM） | 云端 API（或自备 Ollama / LM Studio / llama.cpp） |
| AI 语音（可选） | 部署脚本需 Python 3.8+；手动解压只需 7-Zip |
| 显卡（可选） | AI 语音需 NVIDIA 独显（GPU 加速）；仅界面功能无需显卡 |
| 磁盘空间 | 主程序约 0.4 GB；AI 语音另需约 25 GB |

---

## 🤖 启用 AI 功能（可选）

### 云端大语言模型（LLM）

打开「设置 → LLM 配置」，填写 **API 地址** 与 **API Key**。支持 dmxapi、Ollama、LM Studio 等任意 OpenAI 兼容接口。

### 本地语音服务（ASR / TTS / BERT）

语音识别、语音合成、心情分类依赖本地 AI 服务包，分卷信息见上文「快速开始第 2 步」。

**推荐：一键脚本** —— 见「快速开始第 3 步」。脚本也支持在线下载：把 `github-release/` 下的 `AI-Full`（14 卷）整目录上传到 GitHub Release 或可直链网盘，再加 `--base-url`：

```bash
python download-ai-services.py --flavor full --base-url https://github.com/<你>/<repo>/releases/download/v1.0.0/
```

**备选：手动解压（无需 Python）**

1. 分卷下载到**同一文件夹**
2. 用 7-Zip 解压 `.001`（自动合并全部分卷），得到 `ai-services\`
3. 把整个 `ai-services\` 放到**任意位置**（如 `D:\ai-services`）
4. 打开「设置 → AI 服务」点「选择 AI 服务目录」，指向该 `ai-services\` 文件夹
5. 重启应用

> 记不住位置？「设置 → AI 服务」页会显示当前 AI 服务目录，点「打开目录」直接定位，点「选择目录」可随时更改。放置到位并重启后，黄色提示条消失，即可一键启动本地服务。

---

## ❓ 常见问题

**Q：AI 服务页一直提示缺失？**
确认已在「AI 服务」页点「选择 AI 服务目录」指向你解压出的 `ai-services\` 文件夹，且其中包含 `env`、`full-hub`、`IndexTTS-Bundle` 三个文件夹，然后重启应用。

**Q：AI 服务需要什么显卡？**
AI 语音（TTS / ASR / BERT）需 NVIDIA 独显（GPU 加速）才能运行；仅壁纸、变身、字幕、心情等界面功能无需显卡。

**Q：下载脚本报「未检测到 Python」？**
安装 Python 3.8+ 时勾选「Add Python to PATH」，或改用「备选：手动解压」，效果相同。

**Q：LLM 报连接失败？**
检查 API 地址是否可访问、Key 是否正确；本机 Ollama / LM Studio 需先启动对应服务。
