// settings.preload.js - 设置面板窗口预加载脚本
const { contextBridge, ipcRenderer } = require('electron');
const { Events } = require('../shared/events');

contextBridge.exposeInMainWorld('settingsAPI', {
    // ============================================================
    // 配置读写
    // ============================================================

    getConfig: () => {
        return ipcRenderer.invoke(Events.CONFIG_GET);
    },

    saveConfig: (config) => {
        return ipcRenderer.invoke(Events.CONFIG_SAVE, config);
    },

    onConfigUpdated: (callback) => {
        ipcRenderer.on(Events.CONFIG_UPDATED, (event, config) => callback(config));
    },

    // ============================================================
    // 窗口控制
    // ============================================================

    quit: () => {
        ipcRenderer.send(Events.WINDOW_QUIT);
    },

    // 重启应用（托盘保活下双击 bat 不会重启，需显式重启以加载新代码）
    relaunch: () => {
        ipcRenderer.send(Events.WINDOW_RELAUNCH);
    },

    // 无边框标题栏窗口控制
    minimizeWindow: () => {
        ipcRenderer.send(Events.WINDOW_MINIMIZE);
    },
    toggleMaximize: () => {
        ipcRenderer.send(Events.WINDOW_TOGGLE_MAXIMIZE);
    },
    closeWindow: () => {
        ipcRenderer.send(Events.WINDOW_CLOSE);
    },
    onMaximizeState: (callback) => {
        ipcRenderer.on(Events.WINDOW_MAXIMIZE_STATE, (event, maximized) => callback(maximized));
    },

    // 重复启动提示（已有实例在运行时，新双击 bat 只会唤醒旧实例）
    onSecondInstanceNotice: (callback) => {
        ipcRenderer.on(Events.APP_SECOND_INSTANCE, () => callback());
    },

    // ============================================================
    // 壁纸控制
    // ============================================================

    changeWallpaperImage: (imagePath) => {
        ipcRenderer.send(Events.WALLPAPER_CHANGE_IMAGE, imagePath);
    },

    sendWallpaperConfig: (config) => {
        ipcRenderer.send(Events.WALLPAPER_CONFIG, config);
    },

    // ============================================================
    // 壁纸启动控制
    // ============================================================

    startWallpaper: () => {
        ipcRenderer.send(Events.WINDOW_START_WALLPAPER);
    },

    stopWallpaper: () => {
        ipcRenderer.send(Events.WINDOW_STOP_WALLPAPER);
    },

    getWallpaperState: () => {
        ipcRenderer.send('wallpaper:get-state');
    },

    onWallpaperStateChanged: (callback) => {
        ipcRenderer.on(Events.WALLPAPER_STATE_CHANGED, (event, state) => callback(state));
    },

    // ============================================================
    // 壁纸库（wallpapers 目录）
    // ============================================================

    listWallpapers: () => {
        return ipcRenderer.invoke('wallpaper:list-images');
    },

    openWallpaperFolder: () => {
        return ipcRenderer.invoke('wallpaper:open-folder');
    },

    deleteWallpaper: (imagePath) => {
        return ipcRenderer.invoke('wallpaper:delete-image', imagePath);
    },

    // ============================================================
    // 角色上传（主进程处理文件复制）
    // ============================================================

    uploadTTSModel: (filePath) => {
        return ipcRenderer.invoke(Events.CHARACTER_UPLOAD_TTS, filePath);
    },

    uploadAudio: (filePath) => {
        return ipcRenderer.invoke(Events.CHARACTER_UPLOAD_AUDIO, filePath);
    },

    // IndexTTS 说话人模型（LoRA 目录）与音色库
    importSpeaker: () => {
        return ipcRenderer.invoke(Events.CHARACTER_IMPORT_SPEAKER);
    },

    listSpeakers: () => {
        return ipcRenderer.invoke(Events.CHARACTER_LIST_SPEAKERS);
    },

    listVoices: () => {
        return ipcRenderer.invoke(Events.CHARACTER_LIST_VOICES);
    },

    listPresetVoices: () => {
        return ipcRenderer.invoke(Events.CHARACTER_LIST_PRESET_VOICES);
    },

    applyPresetVoice: (name) => {
        return ipcRenderer.invoke(Events.CHARACTER_APPLY_PRESET_VOICE, name);
    },

    playVoice: (source, name) => {
        return ipcRenderer.invoke(Events.CHARACTER_PLAY_VOICE, { source, name });
    },

    // ============================================================
    // 字幕字体上传（选择本地 .ttf/.otf/.woff2 → 复制到 resources/fonts）
    // ============================================================

    uploadFont: () => {
        return ipcRenderer.invoke(Events.FONT_UPLOAD);
    },

    // 读取已保存字体的 dataURL（设置页预览用）
    getFontBuffer: (fontPath) => {
        return ipcRenderer.invoke(Events.FONT_READ_BUFFER, fontPath);
    },

    // ============================================================
    // 变身音效库（上传/列表/删除/试听）
    // ============================================================

    uploadMorphSound: (filePath) => {
        return ipcRenderer.invoke(Events.MORPH_UPLOAD_SOUND, filePath);
    },

    listMorphSounds: () => {
        return ipcRenderer.invoke(Events.MORPH_LIST_SOUNDS);
    },

    deleteMorphSound: (name) => {
        return ipcRenderer.invoke(Events.MORPH_DELETE_SOUND, name);
    },

    playMorphSound: (name) => {
        return ipcRenderer.invoke(Events.MORPH_PLAY_SOUND, name);
    },

    // ============================================================
    // 变身动画视频库（上传/列表/删除）
    // ============================================================

    uploadMorphVideo: (filePath) => {
        return ipcRenderer.invoke(Events.MORPH_UPLOAD_VIDEO, filePath);
    },

    listMorphVideos: () => {
        return ipcRenderer.invoke(Events.MORPH_LIST_VIDEOS);
    },

    deleteMorphVideo: (name) => {
        return ipcRenderer.invoke(Events.MORPH_DELETE_VIDEO, name);
    },

    restoreMorphDefaults: () => {
        return ipcRenderer.invoke(Events.MORPH_RESTORE_DEFAULTS);
    },

    // ============================================================
    // AI 服务管理（ASR/TTS/LLM/BERT）
    // ============================================================

    startService: (name) => {
        return ipcRenderer.invoke(Events.SERVICES_START, name);
    },

    stopService: (name) => {
        return ipcRenderer.invoke(Events.SERVICES_STOP, name);
    },

    getServicesStatus: () => {
        return ipcRenderer.invoke(Events.SERVICES_GET_STATUS);
    },

    waitServicesRunning: (names, timeoutMs) => {
        return ipcRenderer.invoke('services:wait-running', names, timeoutMs);
    },

    checkAIServices: () => {
        return ipcRenderer.invoke('ai-services:check');
    },

    openAIServicesDir: () => {
        return ipcRenderer.invoke('ai-services:open-dir');
    },

    selectAIServicesDir: () => {
        return ipcRenderer.invoke('ai-services:select-dir');
    },

    onServicesStateChanged: (callback) => {
        ipcRenderer.on(Events.SERVICES_STATE_CHANGED, (event, state) => callback(state));
    },

    onServiceLog: (callback) => {
        ipcRenderer.on(Events.SERVICES_LOG, (event, data) => callback(data));
    },

    // ============================================================
    // AI 链路（用于测试 LLM 连接）
    // ============================================================

    testLLM: (config) => {
        return ipcRenderer.invoke('ai:test-connection', config);
    },

    // TTS 测试合成（用设置页当前配置临时合成一句，返回 dataUrl 试听）
    ttsTest: (config) => {
        return ipcRenderer.invoke(Events.TTS_TEST, config);
    },

    // 拉取平台可用模型列表（api_url + api_key）
    listModels: (payload) => {
        return ipcRenderer.invoke('ai:list-models', payload);
    },

    // ============================================================
    // 文件对话框（通过主进程 dialog）
    // ============================================================

    openFileDialog: (options) => {
        return ipcRenderer.invoke('dialog:open-file', options);
    },

    selectWallpaperImage: () => {
        return ipcRenderer.invoke('wallpaper:select-image');
    },

    // ============================================================
    // 特效预览（转发到壁纸窗口）
    previewEffect: (effect, color, duration) => {
        ipcRenderer.send(Events.WALLPAPER_EFFECT, { effect, color, duration });
    },

    // 变身预览（设置页 → 主进程 → 壁纸窗口，与覆盖层触发同一链路）
    triggerMorph: (morph) => {
        ipcRenderer.send(Events.MORPH_TRIGGER, morph);
    },

    // ============================================================
    // 输入状态上报（正在输入框打字时，全局 T/Q 键避让）
    // ============================================================

    setTypingState: (typing) => {
        ipcRenderer.send(Events.SETTINGS_TYPING_STATE, !!typing);
    },

    // ============================================================
    // 功能模块（记忆/日程/心情/搜索/网页/图片）
    // ============================================================

    listMemories: () => ipcRenderer.invoke(Events.MEMORY_LIST),
    searchMemories: (query) => ipcRenderer.invoke(Events.MEMORY_SEARCH, query),
    addMemory: (payload) => ipcRenderer.invoke(Events.MEMORY_ADD, payload),
    deleteMemory: (id) => ipcRenderer.invoke(Events.MEMORY_DELETE, id),
    clearMemories: () => ipcRenderer.invoke(Events.MEMORY_CLEAR),

    addSchedule: (payload) => ipcRenderer.invoke(Events.SCHEDULE_ADD, payload),
    listSchedule: () => ipcRenderer.invoke(Events.SCHEDULE_LIST),
    setScheduleDone: (id, done) => ipcRenderer.invoke(Events.SCHEDULE_SET_DONE, id, done),
    updateSchedule: (id, patch) => ipcRenderer.invoke(Events.SCHEDULE_UPDATE, id, patch),
    deleteSchedule: (id) => ipcRenderer.invoke(Events.SCHEDULE_DELETE, id),

    getMood: () => ipcRenderer.invoke(Events.MOOD_GET),
    onMoodChanged: (callback) => ipcRenderer.on(Events.MOOD_CHANGED, (event, mood) => callback(mood)),

    webSearch: (query) => ipcRenderer.invoke(Events.WEB_SEARCH, query),
    openUrl: (url) => ipcRenderer.invoke(Events.WEB_OPEN_URL, url),

    uploadImage: () => ipcRenderer.invoke(Events.IMAGE_UPLOAD),
    listImages: () => ipcRenderer.invoke(Events.IMAGE_LIST),
    deleteImage: (filePath) => ipcRenderer.invoke(Events.IMAGE_DELETE, filePath),
    openImage: (filePath) => ipcRenderer.invoke(Events.IMAGE_OPEN, filePath)
});
