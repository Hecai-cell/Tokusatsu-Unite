// chat.preload.js - 聊天弹窗预加载脚本
const { contextBridge, ipcRenderer } = require('electron');
const { Events } = require('../shared/events');

contextBridge.exposeInMainWorld('chatAPI', {
    // 拉取配置
    getConfig: () => ipcRenderer.invoke(Events.CONFIG_GET),

    // 发送文字消息
    sendMessage: (text, images) => ipcRenderer.invoke(Events.AI_SEND_MESSAGE, { text, images }),

    // 拉取对话历史（首次加载 / 崩溃重载后同步气泡，语音与打字共用）
    getHistory: () => ipcRenderer.invoke(Events.AI_HISTORY_GET),

    // 麦克风按钮：请求主进程转发 PTT（ASR 采集在覆盖层）
    requestPtt: () => ipcRenderer.send(Events.CHAT_REQUEST_PTT),

    // 通知主进程聊天弹窗已关闭（Q/Esc/按钮）
    reportClosed: () => ipcRenderer.send(Events.OVERLAY_CHAT_HIDDEN),

    // 主进程通知显示/隐藏
    onToggle: (callback) => {
        ipcRenderer.on(Events.WINDOW_TOGGLE_CHAT, (event, visible) => callback(visible));
    },

    // AI 流式响应
    onChunk: (cb) => ipcRenderer.on(Events.AI_RESPONSE_CHUNK, (e, chunk) => cb(chunk)),
    onEnd: (cb) => ipcRenderer.on(Events.AI_RESPONSE_END, (e, data) => cb(data)),
    onTranslation: (cb) => ipcRenderer.on(Events.AI_TRANSLATION, (e, data) => cb(data)),
    onError: (cb) => ipcRenderer.on(Events.AI_ERROR, (e, err) => cb(err)),
    // T 键语音识别出的用户文本（主进程补发气泡）
    onUserMessage: (cb) => ipcRenderer.on(Events.AI_USER_MESSAGE, (e, data) => cb(data)),

    // 配置更新
    onConfigUpdated: (cb) => ipcRenderer.on(Events.CONFIG_UPDATED, (e, config) => cb(config)),

    // 图片上传（本地保存+展示）
    uploadImage: () => ipcRenderer.invoke(Events.IMAGE_UPLOAD),

    // Agent 工具调用中间状态（对话内搜索/打开网页/日程）
    onToolCall: (cb) => ipcRenderer.on(Events.TOOL_CALL, (e, call) => cb(call)),
    onToolResult: (cb) => ipcRenderer.on(Events.TOOL_RESULT, (e, data) => cb(data))
});
