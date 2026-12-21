// overlay.preload.js - 全屏覆盖层预加载脚本（只负责字幕显示）
const { contextBridge, ipcRenderer } = require('electron');
const { Events } = require('../shared/events');

contextBridge.exposeInMainWorld('overlayAPI', {
    // ---- 配置 ----
    getConfig: () => ipcRenderer.invoke(Events.CONFIG_GET),
    onConfigUpdated: (cb) => ipcRenderer.on(Events.CONFIG_UPDATED, (e, config) => cb(config)),
    // 读取上传字体的二进制 dataURL
    getFontBuffer: (fontPath) => ipcRenderer.invoke(Events.FONT_READ_BUFFER, fontPath),

    // ---- AI 流式响应（驱动字幕）----
    onAIResponseChunk: (cb) => ipcRenderer.on(Events.AI_RESPONSE_CHUNK, (e, chunk) => cb(chunk)),
    onAIResponseEnd: (cb) => ipcRenderer.on(Events.AI_RESPONSE_END, (e, data) => cb(data)),
    onAITranslation: (cb) => ipcRenderer.on(Events.AI_TRANSLATION, (e, data) => cb(data)),
    onAIError: (cb) => ipcRenderer.on(Events.AI_ERROR, (e, err) => cb(err)),

    // ---- 语音：识别出的用户文本 + ASR 状态提示（ASR 采集在隐藏窗口）----
    onUserMessage: (cb) => ipcRenderer.on(Events.AI_USER_MESSAGE, (e, data) => cb(data)),
    onASRNotify: (cb) => ipcRenderer.on(Events.ASR_NOTIFY, (e, message) => cb(message)),
    onRecordingState: (cb) => ipcRenderer.on(Events.OVERLAY_RECORDING_STATE, (e, recording) => cb(recording)),

    // ---- TTS 播放状态（字幕与语音同步：开始显示 / 结束后停留几秒）----
    onTTSStart: (cb) => ipcRenderer.on(Events.TTS_START, () => cb()),
    onTTSEnd: (cb) => ipcRenderer.on(Events.TTS_END, () => cb()),

    // 覆盖层字幕动画（台词动画 overlay-anim 类型：主进程短路触发 → 覆盖层播放）
    onOverlayAnim: (cb) => ipcRenderer.on(Events.OVERLAY_ANIM, (e, data) => cb(data))
});
