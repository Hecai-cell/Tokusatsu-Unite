// asr.preload.js - 隐藏 ASR 采集窗口预加载脚本
const { contextBridge, ipcRenderer } = require('electron');
const { Events } = require('../shared/events');

contextBridge.exposeInMainWorld('asrAPI', {
    getConfig: () => ipcRenderer.invoke(Events.CONFIG_GET),
    onConfigUpdated: (cb) => ipcRenderer.on(Events.CONFIG_UPDATED, (e, config) => cb(config)),

    // T 键 PTT（主进程 → 本窗口）
    onPttToggle: (cb) => ipcRenderer.on(Events.OVERLAY_PTT_TOGGLE, () => cb()),

    // 识别结果 → AI 链路（主进程会给聊天窗补气泡 + 覆盖层显示「用户: xxx」）
    sendMessage: (text) => ipcRenderer.invoke(Events.AI_SEND_MESSAGE, text),

    // 录音状态 → 主进程 → 覆盖层录音指示器
    setRecordingState: (recording) => ipcRenderer.send(Events.OVERLAY_RECORDING_STATE, recording),

    // 语音异常提示 → 主进程 → 覆盖层字幕
    notifyASR: (message) => ipcRenderer.send(Events.ASR_NOTIFY, message)
});
