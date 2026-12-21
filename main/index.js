// index.js - Electron 主进程入口
// 职责：生命周期管理、窗口创建、IPC 注册、托盘
// 架构：控制台窗口（初始界面）随应用启动；壁纸/覆盖层窗口由「启动壁纸」按钮按需创建
const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, session } = require('electron');
const path = require('path');

const {
    createSettingsWindow,
    getWallpaperWindow,
    getOverlayWindow,
    getSettingsWindow,
    closeAllWindows,
    startWallpaper,
    stopWallpaper,
    isWallpaperRunning,
    setWallpaperMode,
    handleWallpaperDrag,
    setPetScale,
    setPetInteractive,
    focusWallpaperWindow,
    getAsrWindow,
    showChat,
    hideChat,
    isChatVisible,
    isChatFocused,
    setFocusChangeCallback
} = require('./windows');

const { configManager } = require('./services/config-manager');
const { Events } = require('../shared/events');

// IPC 模块
const { registerAIIPC } = require('./ipc/ai.ipc');
const { registerCharacterIPC } = require('./ipc/character.ipc');
const { registerServicesIPC } = require('./ipc/services.ipc');
const { registerFeaturesIPC } = require('./ipc/features.ipc');
const { registerMorphIPC } = require('./ipc/morph.ipc');

// AI 服务管理器（ASR/TTS/BERT）
const serviceManager = require('./services/service-manager');

// 模块级状态变量（不挂在 app 上，避免类型和可维护性问题）
let isQuitting = false;
let tray = null;
let wallpaperStartup = null;
let wallpaperStartupPhase = 'idle';

// ============================================================
// IPC 注册
// ============================================================

/**
 * 注册所有 IPC 处理器
 */
function registerAllIPC() {
    registerConfigIPC();
    registerWallpaperIPC();
    registerOverlayIPC();
    registerControlIPC();
    registerSettingsIPC();
    registerAIIPC();
    registerCharacterIPC();
    registerServicesIPC(cancelWallpaperStartup);
    registerFeaturesIPC();
    registerMorphIPC();

    // 服务状态/日志广播：通过 notifyAllWindows 发给所有窗口
    serviceManager.setBroadcaster((channel, data) => notifyAllWindows(channel, data));
}

/**
 * 配置相关 IPC
 */
function registerConfigIPC() {
    const { ipcMain } = require('electron');

    // 获取配置
    ipcMain.handle(Events.CONFIG_GET, async () => {
        return { success: true, config: configManager.get() };
    });

    // 保存配置
    ipcMain.handle(Events.CONFIG_SAVE, async (event, configData) => {
        try {
            configManager.save(configData);
            // 通知所有窗口配置已更新
            notifyAllWindows(Events.CONFIG_UPDATED, configData);
            return { success: true };
        } catch (error) {
            console.error('[IPC] 保存配置失败:', error);
            return { success: false, error: error.message };
        }
    });
}

/**
 * 壁纸相关 IPC
 */
function registerWallpaperIPC() {
    const { ipcMain } = require('electron');

    // 转发音频能量到壁纸窗口
    ipcMain.on(Events.WALLPAPER_AUDIO, (event, data) => {
        const win = getWallpaperWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send(Events.WALLPAPER_AUDIO, data);
        }
    });

    // 转发特效到壁纸窗口
    ipcMain.on(Events.WALLPAPER_EFFECT, (event, data) => {
        const win = getWallpaperWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send(Events.WALLPAPER_EFFECT, data);
        }
    });

    // 转发壁纸配置到壁纸窗口
    ipcMain.on(Events.WALLPAPER_CONFIG, (event, config) => {
        const win = getWallpaperWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send(Events.WALLPAPER_CONFIG, config);
        }
    });

    // 切换壁纸图片
    ipcMain.on(Events.WALLPAPER_CHANGE_IMAGE, (event, imagePath) => {
        const win = getWallpaperWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send(Events.WALLPAPER_CHANGE_IMAGE, imagePath);
        }
    });
}

/**
 * 覆盖层相关 IPC
 */
function registerOverlayIPC() {
    const { ipcMain } = require('electron');

    // 鼠标穿透控制（来自 overlay 窗口）
    ipcMain.on(Events.OVERLAY_MOUSE_PENETRATE, (event, { ignore }) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) {
            win.setIgnoreMouseEvents(ignore, { forward: true });
        }
    });

    // 字幕显示 / TTS 播放完毕回调均由 ai.ipc.js 统一处理（原此处为重复注册的冗余转发器）
}

/**
 * 壁纸启动控制 IPC（控制台窗口 → 主进程）
 */
function registerControlIPC() {
    const { ipcMain } = require('electron');

    // 启动壁纸（自动保障 AI 服务运行）
    ipcMain.on(Events.WINDOW_START_WALLPAPER, () => {
        startWallpaperWithServices();
    });

    // 关闭壁纸
    ipcMain.on(Events.WINDOW_STOP_WALLPAPER, () => {
        stopWallpaperFromControls();
    });

    // 切换壁纸显示模式（全屏 ↔ 无边框小窗 ↔ 终端）
    ipcMain.on(Events.WALLPAPER_SET_MODE, (event, mode) => {
        if (!isWallpaperRunning()) return;
        setWallpaperMode(mode || 'toggle');
    });

    // 小窗/终端手动拖动：在整个屏幕内移动窗口（start/move/end，位移增量由渲染层计算）
    ipcMain.on(Events.WALLPAPER_DRAG, (event, payload) => {
        handleWallpaperDrag(payload?.phase, payload);
    });

    // 终端缩放：设置目标缩放比例（0.4~4.0，由共用菜单缩放滑条调用）
    ipcMain.on(Events.WALLPAPER_PET_ZOOM, (event, scale) => {
        setPetScale(scale);
    });

    // 终端动态穿透：渲染层通知鼠标是否在形象/菜单区域（true 不穿透 / false 穿透）
    ipcMain.on(Events.WALLPAPER_PET_SET_INTERACTIVE, (event, interactive) => {
        setPetInteractive(interactive);
    });

    // 查询壁纸状态（控制台窗口初始化时）
    ipcMain.on('wallpaper:get-state', (event) => {
        event.sender.send(Events.WALLPAPER_STATE_CHANGED, getWallpaperState());
    });
}

/**
 * 广播壁纸运行状态
 */
function getWallpaperState() {
    return { running: isWallpaperRunning(), phase: wallpaperStartupPhase };
}

function broadcastWallpaperState(error) {
    notifyAllWindows(Events.WALLPAPER_STATE_CHANGED, { ...getWallpaperState(), error });
    if (tray) tray.setContextMenu(buildTrayMenu());
}

/**
 * 设置窗口相关 IPC
 */
function registerSettingsIPC() {
    const { ipcMain } = require('electron');

    // 注：显示控制台走托盘/Ctrl+Shift+P/second-instance；
    // 聊天框切换走快捷键/托盘/按键委托。原 WINDOW_SHOW_SETTINGS 与
    // WINDOW_TOGGLE_CHAT 两个 IPC 处理器无任何渲染端调用方，已移除。

    // 聊天弹窗已收回（渲染端 Q/Esc/关闭按钮）→ 同步状态并真正隐藏聊天窗
    ipcMain.on(Events.OVERLAY_CHAT_HIDDEN, () => {
        hideChat();
        // 聊天窗 hide 后焦点交还壁纸窗口，否则此后所有按键无处投递
        focusWallpaperWindow();
        refreshHotkeys();
    });

    // 聊天窗麦克风按钮 → 主进程转发 PTT（ASR 采集在隐藏窗口）
    ipcMain.on(Events.CHAT_REQUEST_PTT, () => {
        togglePttRecording();
    });

    // 无边框控制台标题栏窗口控制
    ipcMain.on(Events.WINDOW_MINIMIZE, (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) win.minimize();
    });
    ipcMain.on(Events.WINDOW_TOGGLE_MAXIMIZE, (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win) return;
        if (win.isMaximized()) win.unmaximize(); else win.maximize();
    });
    ipcMain.on(Events.WINDOW_CLOSE, (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) win.close();
    });

    // 退出应用
    ipcMain.on(Events.WINDOW_QUIT, () => {
        isQuitting = true;
        closeAllWindows();
        app.quit();
    });
}

/**
 * 向所有窗口广播消息
 */
function notifyAllWindows(channel, data) {
    const windows = [getWallpaperWindow(), getOverlayWindow(), getSettingsWindow()];
    windows.forEach(win => {
        if (win && !win.isDestroyed()) {
            win.webContents.send(channel, data);
        }
    });
}

// ============================================================
// 托盘
// ============================================================

function createTray() {
    // 使用 16x16 透明图标作为默认托盘图标
    const iconPath = path.join(__dirname, '..', 'resources', 'icons', 'tray.png');
    let trayIcon;
    try {
        trayIcon = nativeImage.createFromPath(iconPath);
        if (trayIcon.isEmpty()) {
            // 如果图标文件不存在，创建一个 1x1 透明图标
            trayIcon = nativeImage.createEmpty();
        }
    } catch (e) {
        trayIcon = nativeImage.createEmpty();
    }

    tray = new Tray(trayIcon);
    tray.setToolTip('Tokusatsu Unite');

    tray.setContextMenu(buildTrayMenu());

    // 单击托盘图标显示控制台
    tray.on('click', () => {
        createSettingsWindow();
    });
}

/**
 * 构建托盘菜单（壁纸状态变化时重建以刷新文案）
 */
function buildTrayMenu() {
    const running = isWallpaperRunning();
    return Menu.buildFromTemplate([
        { label: 'Tokusatsu Unite v1.0', enabled: false },
        { type: 'separator' },
        {
            label: wallpaperStartup ? '取消壁纸启动' : running ? '关闭壁纸' : '启动壁纸',
            click: toggleWallpaper
        },
        {
            label: '召唤聊天框 (Ctrl+Shift+A)',
            click: () => summonChat()
        },
        {
            label: '显示控制台',
            click: () => createSettingsWindow()
        },
        { type: 'separator' },
        {
            label: '退出',
            click: () => {
                isQuitting = true;
                closeAllWindows();
                app.quit();
            }
        }
    ]);
}

// ============================================================
// 聊天框显示控制（主进程为唯一状态源）
// ============================================================

/**
 * 启动壁纸（统一入口：自动保障 AI 服务运行）
 * 托盘菜单 / Ctrl+Shift+W / 控制台 IPC 都走这里。
 * 服务未运行时先拉起并等待全部服务就绪，再播放启动转场。
 */
async function startWallpaperWithServices() {
    if (isQuitting || isWallpaperRunning() || wallpaperStartup) return;
    const controller = new AbortController();
    wallpaperStartup = controller;
    wallpaperStartupPhase = 'preparing';
    broadcastWallpaperState();
    let error;
    try {
        console.log('[Startup] 正在准备 AI 服务，壁纸将在全部服务就绪后进入');
        const results = await serviceManager.startAllServices(controller.signal);
        const failed = Object.keys(results).filter(name => !results[name].ok);
        if (failed.length) {
            const names = failed.map(name => serviceManager.SERVICE_DEFS[name].name);
            throw new Error(`${names.join('、')}启动失败，请查看 AI 服务日志`);
        }
        const services = serviceManager.SERVICE_DEFS;
        const readiness = await serviceManager.waitUntilRunning(Object.keys(services), 480000, controller.signal);
        if (!readiness.ok) {
            const names = readiness.pending.map(name => services[name].name);
            throw new Error(`${names.join('、')}未就绪，请查看 AI 服务日志`);
        }
        wallpaperStartupPhase = 'transition';
        broadcastWallpaperState();
        await startWallpaper(controller.signal);
    } catch (err) {
        if (!controller.signal.aborted) {
            error = err.message;
            console.error('[Startup] 壁纸启动失败:', err);
        }
    } finally {
        wallpaperStartup = null;
        wallpaperStartupPhase = 'idle';
        if (!isQuitting) broadcastWallpaperState(error);
    }
}

function cancelWallpaperStartup() {
    wallpaperStartup?.abort();
}

function stopWallpaperFromControls() {
    cancelWallpaperStartup();
    stopWallpaper();
    broadcastWallpaperState();
}

function toggleWallpaper() {
    if (wallpaperStartup || isWallpaperRunning()) stopWallpaperFromControls();
    else startWallpaperWithServices();
}

/**
 * 召唤聊天框（Ctrl+Shift+A / 托盘菜单 / Q 键）
 * 仅在壁纸运行时可召唤（聊天窗由 windows.js 独立管理）
 */
function summonChat() {
    if (!isWallpaperRunning()) {
        console.log('[Shortcut] 壁纸未运行，忽略召唤聊天框');
        return;
    }
    console.log('[Chat] 召唤聊天框');
    showChat(true);
}

/** 切换聊天框显示/隐藏（Ctrl+Shift+C） */
function toggleChat() {
    if (!isWallpaperRunning()) return;
    if (isChatVisible()) hideChat(); else showChat(true);
}

/**
 * 按住说话（T 键）→ 通知覆盖层切换录音
 * 仅在壁纸运行且覆盖层存在时转发；录音状态由覆盖层自行维护
 */
function togglePttRecording() {
    if (!isWallpaperRunning()) return;
    const asr = getAsrWindow();
    if (!asr || asr.isDestroyed()) return;
    // 录音需在覆盖层可见时进行（小窗模式覆盖层可能被隐藏），先显示覆盖层以呈现录音指示器
    const overlay = getOverlayWindow();
    if (overlay && !overlay.isDestroyed() && !overlay.isVisible()) {
        overlay.show();
    }
    asr.webContents.send(Events.OVERLAY_PTT_TOGGLE);
}

// ============================================================
// 快捷键
// ============================================================

function registerShortcuts() {
    // 统一注册并检查返回值：注册失败时 Electron 不会报错，
    // 只会静默失效，因此显式告警（此时仍可用窗口级按键兜底）
    const shortcuts = [
        // Ctrl+Shift+P 显示控制台
        ['CommandOrControl+Shift+P', wrapShortcut('显示控制台', () => createSettingsWindow())],
        // Ctrl+Shift+A 召唤聊天框（显示并聚焦输入框）
        ['CommandOrControl+Shift+A', wrapShortcut('召唤聊天框', () => summonChat())],
        // Ctrl+Shift+C 切换聊天框显示/隐藏
        ['CommandOrControl+Shift+C', wrapShortcut('切换聊天框', () => toggleChat())],
        // Ctrl+Shift+W 启动/关闭壁纸
        ['CommandOrControl+Shift+W', wrapShortcut('启动/关闭壁纸', toggleWallpaper)]
    ];

    for (const [accelerator, handler] of shortcuts) {
        try {
            globalShortcut.register(accelerator, handler);
        } catch (e) {
            console.warn(`[Shortcut] 注册异常 ${accelerator}: ${e.message}`);
        }
        // register() 的返回值在新版 Electron 不可靠，用 isRegistered 验证真实结果：
        // 注册失败（被其他程序占用）时静默失效，必须显式告警
        if (globalShortcut.isRegistered(accelerator)) {
            console.log(`[Shortcut] 全局快捷键已注册: ${accelerator}`);
        } else {
            console.warn(`[Shortcut] 全局快捷键注册失败（可能被其他程序占用）: ${accelerator}`);
        }
    }

    // 注册完成后按当前状态刷新单键（T/Q/Esc）
    refreshHotkeys();
}

/**
 * 包装快捷键回调：记录触发 + 捕获异常（避免静默失效）
 */
function wrapShortcut(name, handler) {
    return () => {
        console.log(`[Shortcut] 触发: ${name}`);
        try { handler(); } catch (e) { console.error(`[Shortcut] ${name} 处理异常:`, e); }
    };
}

/** 读取可配置的 PTT 说话键（默认 T） */
function fetchPttKey() {
    try {
        const k = (configManager.get().asr?.ptt_key || 'T').toUpperCase();
        return (k && k.length === 1) ? k : 'T';
    } catch (e) { return 'T'; }
}

/**
 * 按「壁纸运行 + 聊天窗焦点」动态注册/注销单键（T 说话 / Q 聊天 / Esc 退出全屏）。
 * 聊天窗聚焦时注销，让位给打字（Q/Esc 由聊天窗自身的 keydown 处理关闭）。
 */
function refreshHotkeys() {
    // 先注销全部可能注册过的单键，避免残余
    for (const k of new Set([fetchPttKey(), 'Q', 'Escape', 'T'])) {
        try { if (globalShortcut.isRegistered(k)) globalShortcut.unregister(k); } catch (e) { /* 忽略 */ }
    }
    if (!isWallpaperRunning() || isChatFocused()) return;

    const reg = (acc, name, handler) => {
        try { globalShortcut.register(acc, wrapShortcut(name, handler)); }
        catch (e) { console.warn(`[Shortcut] 注册异常 ${acc}:`, e.message); }
        if (globalShortcut.isRegistered(acc)) {
            console.log(`[Shortcut] 单键已注册: ${acc}`);
        } else {
            console.warn(`[Shortcut] 单键注册失败（可能被其他程序占用）: ${acc}`);
        }
    };

    reg(fetchPttKey(), '语音输入', () => togglePttRecording());
    reg('Q', '聊天框', () => { if (isChatVisible()) hideChat(); else showChat(true); });
    reg('Escape', '退出全屏', () => {
        let exitMode = 'windowed';
        try { exitMode = configManager.get().wallpaper?.exitMode || 'windowed'; } catch (e) { /* 忽略 */ }
        setWallpaperMode('exit', exitMode);
    });
}

// ============================================================
// 生命周期
// ============================================================

// 确保单实例
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        // 第二实例启动时，显示并聚焦控制台窗口（唤醒已运行的实例）
        const win = createSettingsWindow();
        try { win.focus(); } catch (e) { /* 忽略 */ }
    });
}

app.whenReady().then(() => {
    // 加载配置
    configManager.load();
    console.log('[Main] 配置已加载');

    // 放行麦克风权限（覆盖层 ASR 语音输入需要 getUserMedia）
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
        return permission === 'media' || permission === 'audioCapture';
    });
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(permission === 'media' || permission === 'audioCapture');
    });

    // 诊断：捕获 preload 脚本错误
    app.on('preload-error', (event, preloadPath, error) => {
        console.error('[Preload Error]', preloadPath, '\n', error && error.stack ? error.stack : error);
    });

    // 只创建控制台窗口（初始界面），壁纸/覆盖层由「启动壁纸」按需创建
    const consoleWin = createSettingsWindow();
    if (consoleWin) {
        consoleWin.webContents.on('console-message', (event, level, message, line, sourceId) => {
            console.log(`[Renderer:${level}] ${message} (${sourceId}:${line})`);
        });
        consoleWin.webContents.on('render-process-gone', (event, details) => {
            console.error('[Renderer Gone]', JSON.stringify(details));
        });
        consoleWin.webContents.on('did-fail-load', (event, code, desc) => {
            console.error('[Did Fail Load]', code, desc);
        });
    }

    // 注册 IPC
    registerAllIPC();

    // 创建托盘
    createTray();

    // 注册快捷键
    registerShortcuts();
    // 聊天窗聚焦/失焦、壁纸启停时动态刷新单键（T/Q/Esc）
    setFocusChangeCallback(() => refreshHotkeys());

    console.log('[Main] 应用启动完成');
}).catch((err) => {
    // 初始化链（IPC 注册/托盘/快捷键/按键委托）中任何一步抛异常，
    // 都会导致「所有按键失效 + 无法召唤聊天框」——必须大声报错，不能静默
    console.error('[Main] 致命初始化异常，快捷键/托盘/按键委托可能全部不可用:', err);
});

// 所有窗口关闭时不退出（托盘保活）
app.on('window-all-closed', () => {
    // 不调用 app.quit()，由托盘「退出」控制
});

app.on('activate', () => {
    // macOS 上点击 dock 图标时显示控制台
    if (BrowserWindow.getAllWindows().length === 0) {
        createSettingsWindow();
    }
});

// 退出前清理
app.on('before-quit', () => {
    isQuitting = true;
    cancelWallpaperStartup();
    globalShortcut.unregisterAll();
    // 停止全部 AI 服务子进程（ASR/TTS/BERT）
    serviceManager.stopAllServices();
});

// 阻止窗口关闭时退出应用（托盘保活模式）
// 控制台窗口关闭 = 隐藏；壁纸/覆盖层关闭 = 隐藏
app.on('browser-window-created', (event, win) => {
    win.on('close', (e) => {
        if (!isQuitting) {
            e.preventDefault();
            win.hide();
        }
    });
});
