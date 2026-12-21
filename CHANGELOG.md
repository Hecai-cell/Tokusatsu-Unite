# 更新日志

## v1.0.3（2026-12-21）— 分发与部署说明整理

### 文档
- 明确分发边界：GitHub 仓库只保存源码与默认资源；Releases 提供两个安装包 + 部署脚本/文档；**AI-Full 14 卷（约 25GB）不通过 GitHub 分发**，统一由夸克网盘完整提供（分享目录 `github-release`）
- 补充夸克网盘链接：https://pan.quark.cn/s/3b3fecd5d61c?pwd=e3PG （提取码 `e3PG`）
- README / INSTALL 重写为清晰的「获取方式 → 网盘下载 → 一键脚本 / 手动解压 → 自建在线下载」流程，列出 14 卷完整文件名与大小
- `github-release/` 在仓库中说明为本地发布暂存目录并整体忽略，不进入代码仓库；根目录补充 `INSTALL.md` / `CHANGELOG.md`
- 更新常见问题：说明为什么 Releases 没有 AI 分卷、分卷缺失/损坏如何排查

### 脚本
- `download-ai-services.py` 仅保留 Full 完整版（移除已取消的 CPU 轻量版入口），示例与提示改为网盘/自建直链，两个副本（`tools/` 与 `github-release/`）同步
- 解压后提示改为可在「设置 → AI 服务」选择自定义 AI 服务目录

## v1.0.2（2026-12-10）— AI 服务目录可自定义 + 精简测试模型 + 修复 TTS 环境

### 新增
- AI 服务目录支持自定义：「AI 服务」页新增「选择 AI 服务目录」，可指向你解压 `ai-services` 到的**任意位置**，不再强制 `%APPDATA%\tokusatsu-unite\ai-services`
- 「AI 服务」页常驻显示当前 AI 服务目录路径，可随时「选择目录」/「打开目录」

### 精简
- 删除 `ai-services\models`（GPT-SoVITS 的测试模型与音源，约 230MB），改用 IndexTTS 后已无用途
- **取消轻量版（CPU）分卷**：由于 torch 为 CUDA 版，纯删 DLL 无法做成可用的 CPU 版，故仅发布完整版 Full（需 NVIDIA 独显）

### 修复
- 修复本地 TTS 无法启动：`IndexTTS-Bundle\.venv` 的 `pyvenv.cfg` 误指向已删除的 `build_venv`，导致报错 `No Python at '.\build_venv\python\python.exe'`，已改为指向系统 Python 3.11 并恢复 CUDA 运行库
- 重新打包 AI-Full 分卷（含修复后的 `pyvenv.cfg` 与完整 CUDA 运行库）
- 验证 ASR / TTS / BERT 三个本地服务均可正常启动并监听端口

## v1.0.1（2026-12-09）— AI 服务部署位置修正

### 修复
- 本地 AI 服务（ASR / TTS / BERT）的放置位置由 `resources\ai-services` 改为 **`%APPDATA%\tokusatsu-unite\ai-services`**（userData）
  - 修复便携版（portable）下 `resources` 为临时目录、AI 服务放进去重启即丢失的问题
  - 安装版 / 便携版通用，且无需管理员权限即可写入
- 「设置 → AI 服务」的「打开 AI 服务目录」按钮：目录不存在时自动创建，点击即定位到正确位置
- 部署脚本 `download-ai-services.py` 默认解压目标改为 `%APPDATA%\tokusatsu-unite`，无需再手动移动
- 更新 README / INSTALL 中的部署说明与提示文案
- 修复 `download-ai-services.py`：`--help` 参数崩溃（`%APPDATA%` 转义问题）；本地解压时自动探测 `AI-Full` / `AI-CPU` 子目录，直接回车即可，无需手动填路径

## v1.0.0（2026-12-08）— 首次发布

### 正式更名
- 项目由「AI 聊天壁纸」正式更名为 **Tokusatsu Unite**
- 应用标识（appId）、托盘提示、窗口标题、设置页标题全部同步更新

### 壁纸与显示
- 三模式壁纸：全屏 / 小窗 / 终端（宠物形象）
- 壁纸库：横向滚轮窗口，可添加 / 删除，单选运行，默认壁纸 `x.png` 不可删除
- 终端第二形态：终端模式触发变身展开第二形态（图一底图 + 图二屏幕层），3 分钟无变身请求自动恢复第一形态

### 变身系统
- 变身台本、音效库、动画库（视频），支持关键词触发与手动预览
- 变身动画（视频）仅全屏模式播放，小窗 / 终端模式不生效
- 音效 / RGB 变色 / 视效 / 音频响应在三模式通用
- RGB 彩色变幻：循环流动所有颜色（非固定色），兼顾各模式音频亮度响应
- 音效库与动画库：固定高度滚轮窗口，可删除，内置默认项 + 一键「恢复默认」

### 人设系统
- 可添加 / 删除 / 编辑人设，仅选定一个运行
- 默认人设「艾克斯奥特曼」不可删除
- 日语人设（ウルトラマンエックス，与 Xio 特捜隊大空大地一体化），字幕中文

### 心情与字幕
- 心情系统：心情值实时显示与音频响应
- 字幕：长文本自动缩放字号 + 底部锚定，避免遮挡

### AI 功能
- 云端大语言模型：支持 dmxapi / Ollama / LM Studio 等 OpenAI 兼容接口
- 本地语音服务（可选部署）：ASR 语音识别、TTS 语音合成（IndexTTS 2.5）、BERT 心情分类
  - 完整版 Full：约 25GB / 14 卷（含 CUDA，需 NVIDIA 独显 GPU 加速）
  - 在线按需下载：`download-ai-services.py` 一键脚本（支持在线下载 / 本地分卷解压）

### 发布形式
- NSIS 安装包 + portable 便携版双轨发布
- 内置 AI 服务检测提示：缺失时在「AI 服务」页显示黄色提示条并可一键打开放置目录
