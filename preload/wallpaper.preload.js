// wallpaper.preload.js - 壁纸窗口预加载脚本
const { contextBridge, ipcRenderer } = require('electron');
const { Events } = require('../shared/events');

contextBridge.exposeInMainWorld('wallpaperAPI', {
    getConfig: () => ipcRenderer.invoke(Events.CONFIG_GET),
    saveConfig: (config) => ipcRenderer.invoke(Events.CONFIG_SAVE, config),

    onAudioData: (cb) => ipcRenderer.on(Events.WALLPAPER_AUDIO, (e, data) => cb(data)),
    onEffect: (cb) => ipcRenderer.on(Events.WALLPAPER_EFFECT, (e, data) => cb(data)),
    // 变身触发（携带 morph 台本条目 + 音效二进制 base64/mime）
    onMorph: (cb) => ipcRenderer.on(Events.MORPH_TRIGGER, (e, data) => cb(data)),
    onConfig: (cb) => ipcRenderer.on(Events.WALLPAPER_CONFIG, (e, config) => cb(config)),
    onImageChange: (cb) => ipcRenderer.on(Events.WALLPAPER_CHANGE_IMAGE, (e, p) => cb(p)),
    onStartupTransition: (cb) => ipcRenderer.on(Events.WALLPAPER_STARTUP_TRANSITION, (e, command, id) => cb(command, id)),
    reportStartupProgress: (stage, id) => ipcRenderer.send(Events.WALLPAPER_STARTUP_PROGRESS, stage, id),
    onConfigUpdated: (cb) => ipcRenderer.on(Events.CONFIG_UPDATED, (e, config) => cb(config)),

    // 模式切换：fullscreen / windowed / pet / toggle
    setMode: (mode) => ipcRenderer.send(Events.WALLPAPER_SET_MODE, mode),
    onModeChanged: (cb) => ipcRenderer.on(Events.WALLPAPER_MODE_CHANGED, (e, mode) => cb(mode)),

    // 手动拖动窗口（仅小窗模式；渲染层按「当前 screenX/Y − 按下时」计算累计位移）
    dragWindow: (phase, data) => ipcRenderer.send(Events.WALLPAPER_DRAG, { phase, ...(data || {}) }),

    // 终端缩放：设置目标缩放比例（0.4~4.0，主进程广播给渲染层，渲染层在 DOM 层缩放形象）
    setPetScale: (scale) => ipcRenderer.send(Events.WALLPAPER_PET_ZOOM, scale),
    onPetScale: (cb) => ipcRenderer.on(Events.WALLPAPER_PET_SCALE_CHANGED, (e, scale) => cb(scale)),
    // 终端动态穿透：通知主进程鼠标是否在形象/菜单区域（true 不穿透 / false 穿透）
    setPetInteractive: (interactive) => ipcRenderer.send(Events.WALLPAPER_PET_SET_INTERACTIVE, interactive),
    // 小窗右键菜单：主进程拦截 Windows 系统菜单后触发（携带 clientX/clientY）
    onShowMenu: (cb) => ipcRenderer.on(Events.WALLPAPER_SHOW_MENU, (e, pos) => cb(pos)),

    // 关闭壁纸（小窗关闭按钮）
    stopWallpaper: () => ipcRenderer.send(Events.WINDOW_STOP_WALLPAPER),

    // TTS 播放（在壁纸窗口播放：这是常驻可见的普通窗口，不受覆盖层无焦点限制）
    onTTSAudio: (cb) => ipcRenderer.on(Events.TTS_AUDIO, (e, data) => cb(data)),
    onTTSStart: (cb) => ipcRenderer.on(Events.TTS_START, () => cb()),
    onTTSEnd: (cb) => ipcRenderer.on(Events.TTS_END, () => cb()),
    notifyTTSPlaybackDone: () => ipcRenderer.send(Events.TTS_PLAYBACK_DONE),
    // 音频真正开始播放（驱动覆盖层字幕与语音同步出现）
    notifyTTSPlaybackStarted: () => ipcRenderer.send(Events.TTS_PLAYBACK_STARTED)
});
