// events.js - 跨窗口事件名常量
// 所有 IPC 通道名集中管理，避免拼写不一致

const Events = {
  // 壁纸相关
  WALLPAPER_AUDIO: 'wallpaper:audio',           // 音频能量数据（覆盖层 → 壁纸）
  WALLPAPER_EFFECT: 'wallpaper:effect',         // 触发特效
  WALLPAPER_CONFIG: 'wallpaper:config',         // 壁纸配置更新
  WALLPAPER_CHANGE_IMAGE: 'wallpaper:change-image', // 切换壁纸图片
  WALLPAPER_STARTUP_TRANSITION: 'wallpaper:startup-transition', // 启动转场
  WALLPAPER_STARTUP_PROGRESS: 'wallpaper:startup-progress', // 壁纸画面准备完成 / 转场结束

  // 对话/字幕相关
  OVERLAY_SUBTITLE: 'overlay:subtitle',         // 显示字幕
  OVERLAY_SUBTITLE_CLEAR: 'overlay:subtitle-clear', // 清除字幕
  OVERLAY_CHAT_MESSAGE: 'overlay:chat-message', // 聊天消息
  OVERLAY_MOUSE_PENETRATE: 'overlay:mouse-penetrate', // 鼠标穿透控制
  OVERLAY_RECORDING_STATE: 'overlay:recording-state', // 录音状态
  OVERLAY_PTT_TOGGLE: 'overlay:ptt-toggle',     // 切换录音（主进程 → 隐藏 ASR 采集窗口）
  OVERLAY_ANIM: 'overlay:anim',                 // 覆盖层字幕动画（台词动画 overlay-anim 类型短路触发）

  // AI 链路
  AI_SEND_MESSAGE: 'ai:send-message',           // 发送消息给 LLM（聊天窗/覆盖层 → 主进程）
  AI_RESPONSE_CHUNK: 'ai:response-chunk',       // LLM 流式响应块（广播：聊天窗 + 覆盖层）
  AI_RESPONSE_END: 'ai:response-end',           // LLM 响应结束
  AI_TRANSLATION: 'ai:translation',             // 翻译结果（日语回复 → 中文字幕）
  AI_ERROR: 'ai:error',                         // AI 错误
  AI_USER_MESSAGE: 'ai:user-message',           // 用户消息广播（ASR 路径，主进程 → 聊天窗补气泡）
  AI_HISTORY_GET: 'ai:get-history',             // 拉取对话历史（聊天窗加载/重载后同步气泡）

  // TTS 相关
  TTS_REQUEST: 'tts:request',                   // 请求 TTS 合成
  TTS_TEST: 'tts:test',                         // 设置页测试合成（传入临时配置，返回 dataURL 试听）
  TTS_AUDIO: 'tts:audio',                       // TTS 音频数据（主进程 → 壁纸窗口播放）
  TTS_START: 'tts:start',                       // TTS 开始播放
  TTS_END: 'tts:end',                           // TTS 播放结束
  TTS_PLAYBACK_DONE: 'tts:playback-done',       // 播放完毕（壁纸窗口 → 主进程）
  TTS_PLAYBACK_STARTED: 'tts:playback-started', // 音频真正开始播放（壁纸窗口 → 主进程 → 覆盖层同步字幕）

  // ASR 语音提示（隐藏采集窗口 → 主进程 → 覆盖层字幕）
  ASR_NOTIFY: 'asr:notify',

  // 配置相关
  CONFIG_GET: 'config:get',                     // 获取配置
  CONFIG_SAVE: 'config:save',                   // 保存配置
  CONFIG_UPDATED: 'config:updated',             // 配置已更新通知

  // 变身（台词触发变身 + 音效库 + RGB 变色 + 动画）
  MORPH_TRIGGER: 'morph:trigger',               // 触发变身（覆盖层 → 主进程 → 壁纸窗口，附带变身台本条目）
  MORPH_UPLOAD_SOUND: 'morph:upload-sound',     // 上传变身音效（复制到 resources/morph-sounds）
  MORPH_LIST_SOUNDS: 'morph:list-sounds',       // 列出变身音效库
  MORPH_DELETE_SOUND: 'morph:delete-sound',     // 删除变身音效
  MORPH_PLAY_SOUND: 'morph:play-sound',         // 试听变身音效（读取二进制为 dataURL）
  MORPH_UPLOAD_VIDEO: 'morph:upload-video',     // 上传变身动画视频（复制到 resources/morph-videos）
  MORPH_LIST_VIDEOS: 'morph:list-videos',       // 列出变身动画视频库
  MORPH_DELETE_VIDEO: 'morph:delete-video',     // 删除变身动画视频
  MORPH_RESTORE_DEFAULTS: 'morph:restore-defaults', // 恢复变身默认（音效库 + 视频库 + 变身台本）

  // 角色设定
  CHARACTER_UPLOAD_TTS: 'character:upload-tts', // 导入 IndexTTS 说话人模型目录（LoRA）
  CHARACTER_UPLOAD_AUDIO: 'character:upload-audio', // 上传参考音频（复制到 IndexTTS voices）
  CHARACTER_LIST_SPEAKERS: 'character:list-speakers', // 查询 IndexTTS 说话人列表
  CHARACTER_LIST_VOICES: 'character:list-voices',     // 查询 IndexTTS 参考音频库
  CHARACTER_IMPORT_SPEAKER: 'character:import-speaker', // 选择并导入说话人模型目录
  CHARACTER_LIST_PRESET_VOICES: 'character:list-preset-voices', // 内置预设参考音频列表
  CHARACTER_APPLY_PRESET_VOICE: 'character:apply-preset-voice', // 应用内置预设参考音频（复制到 voices）
  CHARACTER_PLAY_VOICE: 'character:play-voice',           // 试听参考音频（读取二进制为 dataURL）
  CHARACTER_SAVE: 'character:save',             // 保存角色设定

  // 字体（字幕自定义字体）
  FONT_UPLOAD: 'font:upload',                   // 上传字体文件（复制到 resources/fonts）
  FONT_READ_BUFFER: 'font:read-buffer',         // 读取字体二进制（渲染层 FontFace 用）

  // 窗口管理
  WINDOW_SHOW_SETTINGS: 'window:show-settings', // 显示设置窗口
  WINDOW_TOGGLE_CHAT: 'window:toggle-chat',     // 切换聊天弹窗（主进程 → 聊天窗）
  WINDOW_QUIT: 'window:quit',                   // 退出应用
  WINDOW_RELAUNCH: 'window:relaunch',           // 重启应用（加载最新代码）
  WINDOW_MINIMIZE: 'window:minimize',           // 最小化窗口（无边框控制台标题栏按钮）
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize', // 切换最大化/还原（无边框控制台标题栏按钮）
  WINDOW_CLOSE: 'window:close',                 // 关闭窗口（无边框控制台标题栏按钮）
  WINDOW_MAXIMIZE_STATE: 'window:maximize-state',   // 最大化状态广播（主进程 → 渲染层）
  APP_SECOND_INSTANCE: 'app:second-instance',   // 检测到重复启动
  OVERLAY_CHAT_HIDDEN: 'overlay:chat-hidden',   // 聊天弹窗已关闭（聊天窗 → 主进程同步状态）

  // 聊天弹窗控制
  CHAT_REQUEST_PTT: 'chat:request-ptt',         // 聊天窗麦克风按钮 → 主进程转发 PTT
  CHAT_READY: 'chat:ready',                     // 聊天窗渲染就绪

  // 壁纸启动控制
  WINDOW_START_WALLPAPER: 'window:start-wallpaper',   // 启动壁纸
  WINDOW_STOP_WALLPAPER: 'window:stop-wallpaper',     // 关闭壁纸
  WALLPAPER_STATE_CHANGED: 'wallpaper:state-changed', // 壁纸运行状态广播

  // 壁纸显示模式：fullscreen（全屏） / windowed（小窗） / pet（终端）
  WALLPAPER_SET_MODE: 'wallpaper:set-mode',           // 请求切换模式
  WALLPAPER_MODE_CHANGED: 'wallpaper:mode-changed',   // 模式已变化广播
  WALLPAPER_DRAG: 'wallpaper:drag',                   // 小窗/终端手动拖动（start/move/end，move 携带相对按下点的累计位移 dx/dy）
  WALLPAPER_PET_ZOOM: 'wallpaper:pet-zoom',           // 终端缩放（设置目标缩放比例 0.4~4.0）
  WALLPAPER_PET_SCALE_CHANGED: 'wallpaper:pet-scale-changed', // 终端缩放比例变化广播（主进程 → 壁纸窗口同步滑条）
  WALLPAPER_PET_SET_INTERACTIVE: 'wallpaper:pet-set-interactive', // 终端动态穿透：渲染层通知鼠标是否在形象区域（true 不穿透 / false 穿透）
  WALLPAPER_SHOW_MENU: 'wallpaper:show-menu',           // 主进程拦截小窗系统右键菜单后 → 渲染层弹共用菜单（携带 clientX/Y）

  // AI 服务管理（ASR/TTS/LLM/BERT 本地服务）
  SERVICES_START: 'services:start',
  SERVICES_STOP: 'services:stop',
  SERVICES_GET_STATUS: 'services:get-status',
  SERVICES_STATE_CHANGED: 'services:state-changed',
  SERVICES_LOG: 'services:log',

  // 设置页输入状态（设置页 → 主进程：正在输入框打字时 T/Q 全局键避让）
  SETTINGS_TYPING_STATE: 'settings:typing-state',

  // 功能模块（记忆/日程/心情/搜索/网页/图片）
  // 记忆（内置常开，其余可关停启用）
  MEMORY_LIST: 'memory:list',
  MEMORY_SEARCH: 'memory:search',
  MEMORY_ADD: 'memory:add',
  MEMORY_DELETE: 'memory:delete',
  MEMORY_CLEAR: 'memory:clear',
  // 日程
  SCHEDULE_ADD: 'schedule:add',
  SCHEDULE_LIST: 'schedule:list',
  SCHEDULE_SET_DONE: 'schedule:set-done',
  SCHEDULE_UPDATE: 'schedule:update',
  SCHEDULE_DELETE: 'schedule:delete',
  // 心情
  MOOD_GET: 'mood:get',
  MOOD_CHANGED: 'mood:changed',             // 心情变化广播（主进程 → 窗口）
  // Agent 工具调用（对话内搜索/打开网页/日程）
  TOOL_CALL: 'ai:tool-call',                 // AI 发起工具调用（主进程 → 窗口）
  TOOL_RESULT: 'ai:tool-result',             // 工具执行结果（主进程 → 窗口）
  // 网络搜索 / 打开网页
  WEB_SEARCH: 'web:search',
  WEB_OPEN_URL: 'web:open-url',
  // 图片上传（本地保存+展示）
  IMAGE_UPLOAD: 'image:upload',
  IMAGE_LIST: 'image:list',
  IMAGE_DELETE: 'image:delete',
  IMAGE_OPEN: 'image:open',
};

module.exports = { Events };
