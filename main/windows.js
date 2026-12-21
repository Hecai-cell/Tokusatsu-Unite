// windows.js - 窗口管理（重做版）
// 四类窗口：
//   settingsWindow  控制台（普通窗口，启动时打开）
//   wallpaperWindow 壁纸窗口，三种模式共用同一窗口：
//                     fullscreen 全屏普通窗口（不置顶，可被设置页/聊天窗等新窗口覆盖）
//                     windowed   无边框小窗（可自由缩放/拖动）
//                     pet        终端（透明小窗，可自由拖动，图预留）
//   overlayWindow   全屏透明覆盖层：只负责全屏字幕 + 录音状态显示
//   asrWindow       隐藏的 1x1 采集窗口：只跑 ASR（隔离音频崩溃风险）
//   chatWindow      聊天弹窗（Q 键开关的独立置顶小窗，保留对话历史）
//
// 按键设计（根除旧版 desktop 层窗口拿不到键盘焦点的问题）：
//   不再依赖 before-input-event / 窗口焦点，T/Q/Esc 全部由 index.js
//   的 globalShortcut 状态机按「壁纸运行状态 + 模式 + 聊天窗开关 + 控制台焦点」
//   动态注册/注销，任何模式下按键都能响应。

const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const { getRendererPath, getPreloadPath } = require('./utils/path-resolver');
const { Events } = require('../shared/events');

// 窗口实例引用
let wallpaperWindow = null;
let overlayWindow = null;
let chatWindow = null;
let settingsWindow = null;
let asrWindow = null;
let wallpaperLoad = null;
let wallpaperStarted = false;
let wallpaperTransitionId = 0;

// 焦点变化回调（由 index.js 设置，用于刷新 hotkeys）
let onFocusChangeCallback = null;

function setFocusChangeCallback(cb) {
    onFocusChangeCallback = cb;
}

function notifyFocusChange() {
    if (onFocusChangeCallback) onFocusChangeCallback();
}

/**
 * 让字幕覆盖层始终压在壁纸之上。
 * 壁纸是普通全屏窗口（可被其他窗口覆盖），字幕靠自身 alwaysOnTop 保持可见；
 * 但窗口 raise 顺序变化后覆盖层可能被重新压到下面，这里显式抬一次。
 */
function ensureOverlayOnTop() {
    if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
    try {
        overlayWindow.setAlwaysOnTop(true, 'screen-saver');
        overlayWindow.moveTop();
    } catch (e) { /* 忽略 */ }
}

// 壁纸显示模式：'fullscreen' | 'windowed' | 'pet'
let wallpaperMode = 'fullscreen';

// 小窗默认尺寸 / 最小尺寸（可自由调节大小）
const WINDOWED_DEFAULT = { width: 560, height: 315 };
const WINDOWED_MIN = { width: 240, height: 135 };
// 终端尺寸（图未完成，先用占位）
const PET_SIZE = { width: 260, height: 300 };
// 终端缩放范围（滚轮缩放会程序化调整窗口尺寸）
const PET_MIN_SCALE = 0.4;
const PET_MAX_SCALE = 4.0;
// 终端当前缩放比例（会话内保持，切回终端模式沿用）
let petScale = 1.0;
// 手动拖动状态：true 表示拖拽中（start 置位，end 复位）
let dragState = null;
// 拖拽起点：start 时记录的窗口左上角位置（DIP），move 时用「起点 + 累计位移」绝对定位，
// 避免相邻事件增量逐帧累积误差导致窗口越拖越偏
let dragStartPos = null;
// 拖拽起点光标位置（screen.getCursorScreenPoint 返回 DIP）：与 getPosition/setPosition 同坐标系。
// 渲染层 e.screenX 在高 DPI 下可能是物理像素，与 DIP 不一致会导致窗口「放大/偏移」，
// 所以位移统一由主进程用光标 DIP 差值计算。
let dragStartCursor = null;
// 终端动态穿透状态：true=鼠标在形象区域（不穿透） / false=穿透 / null=未初始化
let petInteractState = null;
// 全屏 overscan（覆盖 DPI 取整缝隙）
const OVERSCAN = 4;

// 崩溃自愈节流：10 秒内崩溃超过 3 次就停止自动重载，
// 避免「重载 → 立刻再崩 → 再重载」的死循环（表现为字幕反复重播/卡死）。
const CRASH_WINDOW_MS = 10000;
const CRASH_MAX = 3;
let overlayCrashTimes = [];
let chatCrashTimes = [];
let wallpaperCrashTimes = [];
let asrCrashTimes = [];

function shouldAutoReload(crashTimes, name) {
    const now = Date.now();
    const recent = crashTimes.filter(t => now - t < CRASH_WINDOW_MS);
    recent.push(now);
    if (recent.length > CRASH_MAX) {
        console.error(`[Windows] ${name} 10 秒内崩溃 ${recent.length} 次，已停止自动重载（请检查渲染进程错误）`);
        return { reload: false, times: recent };
    }
    return { reload: true, times: recent };
}

/**
 * 创建壁纸窗口（透明，以兼容终端模式；全屏/小窗时画面本身不透明）
 */
function createWallpaperWindow() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.size;

    wallpaperWindow = new BrowserWindow({
        x: -OVERSCAN,
        y: -OVERSCAN,
        width: width + OVERSCAN * 2,
        height: height + OVERSCAN * 2,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        show: false,
        enableLargerThanScreen: true,
        webPreferences: {
            preload: getPreloadPath('wallpaper'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            // 壁纸启动由 IPC 触发，开机音效需要在没有页面手势时播放。
            autoplayPolicy: 'no-user-gesture-required',
            // ASR 的 ScriptProcessor 回调跑在主线程：窗口被遮挡/失焦时若被节流，
            // 采集会断续甚至完全停掉（表现为「麦克风没反应」），必须关闭后台节流
            backgroundThrottling: false
        }
    });

    // 全屏壁纸改用「普通窗口」而不是 desktop 置顶层：
    //   1. 普通窗口不置顶，设置页/聊天窗等新窗口天然可以覆盖它
    //   2. desktop 置顶层在 Windows 上会盖住字幕覆盖层，导致全屏下看不到字幕
    // 字幕覆盖层自己保持 alwaysOnTop，所以始终显示在壁纸之上。
    wallpaperWindow.setAlwaysOnTop(false);
    wallpaperWindow.setIgnoreMouseEvents(false);
    wallpaperLoad = wallpaperWindow.loadFile(getRendererPath('wallpaper/index.html'));
    wallpaperLoad.catch(error => console.error('[Windows] 壁纸页面加载失败:', error));

    wallpaperWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        console.log(`[Wallpaper:${level}] ${message} (${sourceId}:${line})`);
    });

    // 壁纸窗口承载 TTS 播放，渲染进程崩溃会导致画面消失，必须留痕并自愈（限流）
    wallpaperWindow.webContents.on('render-process-gone', (event, details) => {
        console.error(`[Windows] 壁纸渲染进程退出: ${JSON.stringify(details)}`);
        if (wallpaperStarted && details.reason && details.reason !== 'clean-exit') {
            const verdict = shouldAutoReload(wallpaperCrashTimes, '壁纸窗口');
            wallpaperCrashTimes = verdict.times;
            if (!verdict.reload) {
                // 壁纸窗口是全屏交互窗口，渲染进程死后窗口仍会吞掉鼠标（整屏点不动）。
                // 达到崩溃上限必须销毁窗口，把桌面还给用户。
                console.error('[Windows] 壁纸窗口崩溃过多，已销毁窗口以恢复桌面操作');
                try { wallpaperWindow.destroy(); } catch (e) { /* 忽略 */ }
                return;
            }
            // 崩溃瞬间先隐藏窗口：死掉的渲染窗口仍会挡住桌面并吞掉鼠标
            try { wallpaperWindow.hide(); } catch (e) { /* 忽略 */ }
            const win = wallpaperWindow;
            setTimeout(() => {
                try {
                    if (wallpaperStarted && wallpaperWindow === win && !win.isDestroyed()) {
                        win.webContents.once('did-finish-load', () => {
                            if (wallpaperStarted && wallpaperWindow === win && !win.isDestroyed()) {
                                win.showInactive();
                                ensureOverlayOnTop();
                                try {
                                    win.setIgnoreMouseEvents(false);
                                } catch (e) { /* 忽略 */ }
                            }
                        });
                        win.webContents.reloadIgnoringCache();
                        console.warn('[Windows] 壁纸窗口已自动重载（崩溃自愈）');
                    }
                } catch (e) { /* 窗口已销毁 */ }
            }, 1000);
        }
    });

    // 渲染进程「卡死」（不是崩溃）时窗口会吞掉鼠标，整屏点不动。
    // 立即开启鼠标穿透把桌面操作还给用户；恢复后再还原交互。
    wallpaperWindow.on('unresponsive', () => {
        console.error('[Windows] 壁纸窗口无响应，已临时开启鼠标穿透');
        try { wallpaperWindow.setIgnoreMouseEvents(true, { forward: true }); } catch (e) { /* 忽略 */ }
    });
    wallpaperWindow.on('responsive', () => {
        console.warn('[Windows] 壁纸窗口已恢复响应');
        if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
        try { wallpaperWindow.setIgnoreMouseEvents(false); } catch (e) { /* 忽略 */ }
    });

    wallpaperWindow.on('closed', () => {
        wallpaperWindow = null;
        wallpaperLoad = null;
        wallpaperStarted = false;
    });
    // 壁纸窗获得/失去焦点时刷新 hotkeys（聊天窗打开时点击壁纸可恢复按键）
    wallpaperWindow.on('focus', notifyFocusChange);
    wallpaperWindow.on('blur', notifyFocusChange);

    wallpaperMode = 'fullscreen';
    applyWallpaperMode('fullscreen');
    return wallpaperWindow;
}

/**
 * 创建全屏透明覆盖层（只负责字幕显示）
 * 永久鼠标穿透：聊天交互已移到独立 chatWindow，覆盖层不再需要任何点击，
 * 因此它永远不会参与键盘/鼠标焦点竞争。
 * 注意：TTS 播放与 ASR 采集都在壁纸窗口，不要在这个透明、不可聚焦的窗口里
 * 创建 AudioContext / getUserMedia——那会让渲染进程崩溃（0xC0000005）。
 */
function createOverlayWindow() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.size;

    overlayWindow = new BrowserWindow({
        x: 0,
        y: 0,
        width,
        height,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        skipTaskbar: true,
        focusable: false,          // 永不参与焦点竞争
        show: false,
        webPreferences: {
            preload: getPreloadPath('overlay'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false, // 无焦点窗口也保证音频采集/动画正常
            autoplayPolicy: 'no-user-gesture-required' // 覆盖层无用户激活，允许音频自动播放
        }
    });

    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });
    overlayWindow.loadFile(getRendererPath('overlay/index.html'));

    overlayWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        console.log(`[Overlay:${level}] ${message} (${sourceId}:${line})`);
    });
    // 渲染进程诊断：frame 死亡/加载失败都会导致字幕与语音链路静默中断，必须留痕
    overlayWindow.webContents.on('render-process-gone', (event, details) => {
        console.error(`[Windows] 覆盖层渲染进程退出: ${JSON.stringify(details)}`);
        // 非正常退出（崩溃/OOM）时 1 秒后自动重载覆盖层；但必须限流，
        // 否则渲染进程反复崩溃会形成无限重载（字幕重复播放、永远无法覆盖全屏）。
        if (details.reason && details.reason !== 'clean-exit') {
            const verdict = shouldAutoReload(overlayCrashTimes, '覆盖层');
            overlayCrashTimes = verdict.times;
            if (!verdict.reload) return;
            setTimeout(() => {
                try {
                    if (overlayWindow && !overlayWindow.isDestroyed()) {
                        overlayWindow.webContents.reloadIgnoringCache();
                        console.warn('[Windows] 覆盖层已自动重载（崩溃自愈）');
                    }
                } catch (e) { /* 窗口已销毁 */ }
            }, 1000);
        }
    });
    overlayWindow.webContents.on('did-fail-load', (event, code, desc, url, isMainFrame) => {
        if (isMainFrame) console.error(`[Windows] 覆盖层加载失败: ${code} ${desc} ${url}`);
    });
    overlayWindow.webContents.on('did-navigate', (event, url) => {
        console.warn(`[Windows] 覆盖层发生导航（不应发生）: ${url}`);
    });

    overlayWindow.once('ready-to-show', () => {
        overlayWindow.showInactive(); // 显示但不抢焦点
        console.log('[Windows] 覆盖层已显示');
    });

    overlayWindow.on('closed', () => { overlayWindow = null; });
    return overlayWindow;
}

/**
 * 创建聊天弹窗（懒加载；hide 不销毁 → 对话历史天然保留）
 */
function createChatWindow() {
    if (chatWindow && !chatWindow.isDestroyed()) return chatWindow;

    const wa = screen.getPrimaryDisplay().workAreaSize;
    const W = 420, H = 600;

    chatWindow = new BrowserWindow({
        width: W,
        height: H,
        x: Math.max(10, wa.width - W - 24),
        y: Math.max(10, wa.height - H - 24),
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: true,
        resizable: false,
        movable: true,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        show: false,
        webPreferences: {
            preload: getPreloadPath('chat'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false
        }
    });

    chatWindow.setAlwaysOnTop(true, 'screen-saver');
    chatWindow.loadFile(getRendererPath('chat/index.html'));

    chatWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        console.log(`[Chat:${level}] ${message} (${sourceId}:${line})`);
    });
    // 渲染进程诊断 + 崩溃自愈（重载后对话历史由主进程补发当前对话内容）
    chatWindow.webContents.on('render-process-gone', (event, details) => {
        console.error(`[Windows] 聊天窗渲染进程退出: ${JSON.stringify(details)}`);
        if (details.reason && details.reason !== 'clean-exit') {
            const verdict = shouldAutoReload(chatCrashTimes, '聊天窗');
            chatCrashTimes = verdict.times;
            if (!verdict.reload) return;
            setTimeout(() => {
                try {
                    if (chatWindow && !chatWindow.isDestroyed()) {
                        chatWindow.webContents.reloadIgnoringCache();
                        console.warn('[Windows] 聊天窗已自动重载（崩溃自愈）');
                    }
                } catch (e) { /* 窗口已销毁 */ }
            }, 1000);
        }
    });
    chatWindow.webContents.on('did-fail-load', (event, code, desc, url, isMainFrame) => {
        if (isMainFrame) console.error(`[Windows] 聊天窗加载失败: ${code} ${desc} ${url}`);
    });

    // 用户切到别的窗口时不自动隐藏（方便对照），仅关闭按钮/Q/Esc 隐藏
    chatWindow.on('closed', () => { chatWindow = null; });
    // 聊天窗焦点变化时刷新 hotkeys（聚焦时注销 T/Q/Esc 让位打字，失焦时恢复）
    chatWindow.on('focus', notifyFocusChange);
    chatWindow.on('blur', notifyFocusChange);
    return chatWindow;
}

/**
 * 创建隐藏的 ASR 采集窗口
 * 语音采集必须与壁纸/覆盖层隔离：
 *   - 在透明/桌面层窗口里建音频采集会让渲染进程崩溃（0xC0000005）
 *   - 壁纸窗口是全屏交互窗口，一旦渲染进程死掉整屏都点不动
 * 本窗口 1x1、不可见、不参与焦点，即使崩溃也只影响语音功能
 */
function createAsrWindow() {
    if (asrWindow && !asrWindow.isDestroyed()) return asrWindow;

    asrWindow = new BrowserWindow({
        width: 1,
        height: 1,
        x: 0,
        y: 0,
        show: false,
        frame: false,
        transparent: false,
        hasShadow: false,
        focusable: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        webPreferences: {
            preload: getPreloadPath('asr'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            // 隐藏窗口默认会被后台节流，音频采集与定时器必须保持全速
            backgroundThrottling: false
        }
    });

    asrWindow.loadFile(getRendererPath('asr/index.html'));

    asrWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        console.log(`[Asr:${level}] ${message} (${sourceId}:${line})`);
    });
    asrWindow.webContents.on('did-fail-load', (event, code, desc, url, isMainFrame) => {
        if (isMainFrame) console.error(`[Windows] ASR 采集窗加载失败: ${code} ${desc} ${url}`);
    });

    asrWindow.webContents.on('render-process-gone', (event, details) => {
        console.error(`[Windows] ASR 采集进程退出: ${JSON.stringify(details)}`);
        // 采集进程死了，录音指示器必须复位，否则覆盖层会一直显示「录音中」
        if (overlayWindow && !overlayWindow.isDestroyed()) {
            try { overlayWindow.webContents.send(Events.OVERLAY_RECORDING_STATE, false); } catch (e) { /* 忽略 */ }
        }
        if (!details.reason || details.reason === 'clean-exit') return;
        const verdict = shouldAutoReload(asrCrashTimes, 'ASR 采集窗口');
        asrCrashTimes = verdict.times;
        if (!verdict.reload) {
            console.error('[Windows] ASR 采集反复崩溃，已放弃语音采集（画面与按键不受影响）');
            return;
        }
        setTimeout(() => {
            try {
                if (asrWindow && !asrWindow.isDestroyed()) {
                    asrWindow.webContents.reloadIgnoringCache();
                    console.warn('[Windows] ASR 采集窗口已自动重载');
                }
            } catch (e) { /* 窗口已销毁 */ }
        }, 1000);
    });

    asrWindow.on('closed', () => { asrWindow = null; });
    return asrWindow;
}

/** 销毁 ASR 采集窗口（释放麦克风） */
function destroyAsrWindow() {
    if (asrWindow && !asrWindow.isDestroyed()) {
        try { asrWindow.destroy(); } catch (e) { /* 忽略 */ }
    }
    asrWindow = null;
}

/** 显示聊天弹窗（首次会创建窗口） */
function showChat(focusInput = true) {
    const win = createChatWindow();
    const notifyVisible = () => {
        if (!win.isDestroyed()) win.webContents.send(Events.WINDOW_TOGGLE_CHAT, { visible: true, focusInput });
    };
    if (!win.isVisible()) {
        // focusInput=false 用于「启动壁纸时默认打开」：显示但不抢焦点，
        // 避免全屏壁纸刚出来就把设置页/桌面焦点抢走
        if (focusInput) win.show(); else win.showInactive();
    }
    if (focusInput) win.focus();
    // 首次创建时页面可能仍在加载，等 did-finish-load 再发，避免「显示并聚焦输入框」事件丢失
    if (win.webContents.isLoading()) {
        win.webContents.once('did-finish-load', notifyVisible);
    } else {
        notifyVisible();
    }
}

/** 隐藏聊天弹窗（不销毁，历史保留） */
function hideChat() {
    if (chatWindow && !chatWindow.isDestroyed()) {
        chatWindow.webContents.send(Events.WINDOW_TOGGLE_CHAT, { visible: false });
        chatWindow.hide();
    }
}

function isChatVisible() {
    return !!(chatWindow && !chatWindow.isDestroyed() && chatWindow.isVisible());
}

function isChatFocused() {
    return !!(chatWindow && !chatWindow.isDestroyed() && chatWindow.isFocused());
}

/**
 * 创建控制台窗口
 */
function createSettingsWindow() {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.show();
        settingsWindow.focus();
        return settingsWindow;
    }

    settingsWindow = new BrowserWindow({
        width: 1020,
        height: 780,
        frame: false,
        resizable: true,
        minimizable: true,
        maximizable: true,
        title: 'Tokusatsu Unite - 控制台',
        backgroundColor: '#02080d',
        icon: path.join(__dirname, '..', 'resources', 'icons', 'logo.png'),
        show: false,
        webPreferences: {
            preload: getPreloadPath('settings'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        }
    });

    settingsWindow.setMenu(null);
    settingsWindow.loadFile(getRendererPath('settings/index.html'));

    settingsWindow.once('ready-to-show', () => {
        settingsWindow.show();
        console.log('[Windows] 控制台窗口已显示');
    });

    settingsWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        console.log(`[Settings:${level}] ${message} (${sourceId}:${line})`);
    });

    settingsWindow.on('maximize', () => {
        settingsWindow.webContents.send(Events.WINDOW_MAXIMIZE_STATE, true);
    });
    settingsWindow.on('unmaximize', () => {
        settingsWindow.webContents.send(Events.WINDOW_MAXIMIZE_STATE, false);
    });

    settingsWindow.on('closed', () => { settingsWindow = null; });
    return settingsWindow;
}

function playWallpaperTransition(win, signal) {
    const contents = win.webContents;
    const id = ++wallpaperTransitionId;
    return new Promise((resolve, reject) => {
        let prepared = false;
        let settled = false;
        const timeout = setTimeout(() => finish(new Error('壁纸转场等待超时')), 18000);
        const onAbort = () => finish(signal.reason);
        const onClose = () => finish(new Error('壁纸窗口已关闭'));
        const onCrash = () => finish(new Error('壁纸渲染进程异常退出'));
        const onProgress = (event, stage, transitionId) => {
            if (event.sender !== contents || transitionId !== id) return;
            if (stage === 'prepared' && !prepared) {
                prepared = true;
                try {
                    win.show();
                    contents.send(Events.WALLPAPER_STARTUP_TRANSITION, 'play', id);
                } catch (error) {
                    finish(error);
                }
            } else if (stage === 'finished' && prepared) {
                finish();
            }
        };
        function finish(error) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            signal.removeEventListener('abort', onAbort);
            win.removeListener('closed', onClose);
            contents.removeListener('render-process-gone', onCrash);
            ipcMain.removeListener(Events.WALLPAPER_STARTUP_PROGRESS, onProgress);
            if (error) reject(error); else resolve();
        }
        win.once('closed', onClose);
        contents.once('render-process-gone', onCrash);
        ipcMain.on(Events.WALLPAPER_STARTUP_PROGRESS, onProgress);
        signal.addEventListener('abort', onAbort, { once: true });
        wallpaperLoad.then(() => {
            if (settled || signal.aborted || win.isDestroyed()) return;
            contents.send(Events.WALLPAPER_MODE_CHANGED, 'fullscreen');
            contents.send(Events.WALLPAPER_STARTUP_TRANSITION, 'prepare', id);
        }).catch(finish);
    });
}

async function startWallpaper(signal) {
    signal.throwIfAborted();
    const win = wallpaperWindow || createWallpaperWindow();
    applyWallpaperMode('fullscreen');
    try {
        await playWallpaperTransition(win, signal);
        signal.throwIfAborted();
    } catch (error) {
        if (!win.isDestroyed()) win.destroy();
        throw error;
    }
    wallpaperStarted = true;

    if (!overlayWindow || overlayWindow.isDestroyed()) {
        createOverlayWindow();
    } else if (!overlayWindow.isVisible()) {
        overlayWindow.showInactive();
    }

    // 语音采集窗口（隐藏）：只有壁纸运行时才需要麦克风
    if (!asrWindow || asrWindow.isDestroyed()) {
        createAsrWindow();
    }

    // 聊天窗默认打开（不抢焦点）：语音 T 键与打字共用同一份对话历史，
    // 从一开始就累积气泡，用户随时可按 Q 收起/弹出
    showChat(false);

    console.log('[Windows] 壁纸已启动');
    notifyFocusChange(); // 壁纸启动 → 主进程注册单键 T/Q/Esc
    return true;
}

/**
 * 关闭壁纸：隐藏全部壁纸相关窗口（保留实例由托盘保活，这里直接关闭聊天窗释放麦克风）
 */
function stopWallpaper() {
    wallpaperStarted = false;
    if (wallpaperWindow && !wallpaperWindow.isDestroyed()) wallpaperWindow.hide();
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
    if (chatWindow && !chatWindow.isDestroyed()) chatWindow.hide();
    // 关闭壁纸即释放麦克风（下次启动壁纸会重新创建采集窗口）
    destroyAsrWindow();
    wallpaperMode = 'fullscreen';

    if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.show();
        try { settingsWindow.focus(); } catch (e) { /* 忽略 */ }
    }
    console.log('[Windows] 壁纸已关闭');
    notifyFocusChange(); // 壁纸关闭 → 主进程注销单键
    return true;
}

function isWallpaperRunning() {
    return !!(wallpaperStarted && wallpaperWindow && !wallpaperWindow.isDestroyed() && wallpaperWindow.isVisible());
}

/**
 * 切换壁纸显示模式
 * @param {'fullscreen'|'windowed'|'pet'|'toggle'|'exit'} mode
 *        exit = 按配置的退出模式（全屏按 Esc 时使用）
 */
function setWallpaperMode(mode, exitMode) {
    if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return wallpaperMode;

    let target = mode;
    if (mode === 'toggle') {
        target = wallpaperMode === 'fullscreen' ? (exitMode || 'windowed') : 'fullscreen';
    } else if (mode === 'exit') {
        target = wallpaperMode === 'fullscreen' ? (exitMode || 'windowed') : 'fullscreen';
    }

    applyWallpaperMode(target);
    wallpaperWindow.webContents.send(Events.WALLPAPER_MODE_CHANGED, target);
    console.log(`[Windows] 壁纸模式切换为: ${target}`);
    return target;
}

/**
 * 按模式调整壁纸窗口 OS 级属性与渲染样式
 */
function applyWallpaperMode(mode) {
    if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
    wallpaperMode = mode;
    const wp = wallpaperWindow;
    const display = screen.getPrimaryDisplay();

    if (mode === 'fullscreen') {
        const { width, height } = display.size;
        // 必须重置终端模式留下的最大/最小尺寸约束，否则全屏 setBounds 会被钳制
        wp.setMinimumSize(0, 0);
        wp.setMaximumSize(0, 0);
        wp.setResizable(false);
        wp.setMovable(false);
        wp.setMinimizable(false);
        wp.setSkipTaskbar(true);
        // 全屏 = 普通窗口（不置顶）：设置页/聊天窗等新窗口可以正常覆盖它
        wp.setAlwaysOnTop(false);
        wp.setIgnoreMouseEvents(false);
        wp.setBounds({
            x: -OVERSCAN,
            y: -OVERSCAN,
            width: width + OVERSCAN * 2,
            height: height + OVERSCAN * 2
        });
        ensureOverlayOnTop();
    } else if (mode === 'windowed') {
        const wa = display.workAreaSize;
        const winW = Math.min(WINDOWED_DEFAULT.width, Math.round(wa.width * 0.5));
        const winH = Math.min(WINDOWED_DEFAULT.height, Math.round(wa.height * 0.5));
        // 重置终端模式的尺寸约束，否则小窗会被钳制
        wp.setMaximumSize(0, 0);
        wp.setMinimumSize(WINDOWED_MIN.width, WINDOWED_MIN.height);
        wp.setResizable(true);   // 自由调节大小
        wp.setMovable(true);     // 自由拖动
        wp.setMinimizable(true);
        wp.setSkipTaskbar(false);
        wp.setAlwaysOnTop(false);
        wp.setIgnoreMouseEvents(false);
        wp.setBounds({
            x: wa.width - winW - 40,
            y: wa.height - winH - 40,
            width: winW,
            height: winH
        });
    } else if (mode === 'pet') {
        const { width, height } = display.size;
        // 终端（照抄 dsh-pet）：窗口全屏透明 + 置顶 + 默认鼠标穿透。
        // 形象用 DOM 在窗口内定位（position:fixed），拖拽/缩放只改 DOM，不移动/resize 窗口，
        // 从根本上消除「移动窗口导致形象偏移/放大」的问题。透明区域穿透，形象区域由渲染层动态切换。
        wp.setMinimumSize(0, 0);
        wp.setMaximumSize(0, 0);
        wp.setResizable(false);
        wp.setMovable(false);
        wp.setMinimizable(false);
        wp.setSkipTaskbar(true);
        wp.setAlwaysOnTop(true, 'screen-saver');
        wp.moveTop();
        petInteractState = null;
        wp.setIgnoreMouseEvents(true, { forward: true });
        wp.setBounds({
            x: -OVERSCAN,
            y: -OVERSCAN,
            width: width + OVERSCAN * 2,
            height: height + OVERSCAN * 2
        });
        broadcastPetScale();
    }
}

/**
 * 小窗 / 终端手动拖动：在整块屏幕上移动窗口。
 * phase: 'start'（记录窗口起点）→ 'move'（携带自按下以来的累计位移 dx/dy）→ 'end'
 * 渲染层按「当前 screenX/Y − 按下时 screenX/Y」算出累计位移，主进程用「起点 + 累计位移」
 * 绝对定位，规避相邻事件增量逐帧累积导致的越拖越偏。
 */
function handleWallpaperDrag(phase, payload) {
    if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
    if (phase === 'start') {
        dragState = true;
        dragStartPos = wallpaperWindow.getPosition();
        dragStartCursor = screen.getCursorScreenPoint();
    } else if (phase === 'move' && dragState && dragStartPos) {
        let dx, dy;
        if (dragStartCursor) {
            // 主进程用光标 DIP 差值计算位移，和 getPosition/setPosition 同一坐标系，
            // 规避渲染层 e.screenX 在高 DPI 下单位不一致导致的「拖拽放大/偏移」
            const cur = screen.getCursorScreenPoint();
            dx = cur.x - dragStartCursor.x;
            dy = cur.y - dragStartCursor.y;
        } else {
            dx = payload && payload.dx;
            dy = payload && payload.dy;
        }
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
        // 绝对锚点：窗口位置 = 拖拽起点 + 自按下以来的累计位移，杜绝逐帧增量累积误差
        wallpaperWindow.setPosition(
            Math.round(dragStartPos[0] + dx),
            Math.round(dragStartPos[1] + dy)
        );
    } else if (phase === 'end') {
        dragState = null;
        dragStartPos = null;
        dragStartCursor = null;
    }
}

/**
 * 终端缩放：设置目标缩放比例（0.4~4.0），只更新 petScale 并广播给渲染层，
 * 由渲染层在 DOM 层调整形象尺寸（照抄 dsh-pet，不 resize 窗口）。
 */
function setPetScale(scale) {
    const next = Math.min(PET_MAX_SCALE, Math.max(PET_MIN_SCALE, Number(scale) || petScale));
    if (Math.abs(next - petScale) < 1e-4) {
        broadcastPetScale();
        return;
    }
    petScale = next;
    broadcastPetScale();
}

/**
 * 终端动态穿透：渲染层根据鼠标是否在形象/菜单区域调用。
 * interactive=true 时不穿透（接收拖拽/点击），false 时穿透（透明区域点击直达桌面）。
 */
function setPetInteractive(interactive) {
    if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
    if (wallpaperMode !== 'pet') return;
    const want = !!interactive;
    if (petInteractState === want) return;
    petInteractState = want;
    wallpaperWindow.setIgnoreMouseEvents(!want, { forward: true });
}

/**
 * 把当前终端缩放比例广播给壁纸窗口（进入终端模式 / 缩放变化时同步菜单滑条）
 */
function broadcastPetScale() {
    if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
    try {
        wallpaperWindow.webContents.send(Events.WALLPAPER_PET_SCALE_CHANGED, petScale);
    } catch (e) { /* 忽略 */ }
}

function getWallpaperWindow() { return wallpaperWindow; }

/**
 * 将键盘焦点还给壁纸窗口。
 * 覆盖层/聊天框收回后 Windows 会收回其焦点，desktop 层壁纸窗口不会被系统自动聚焦，
 * 必须显式还回，否则之后所有按键无处投递。
 */
function focusWallpaperWindow() {
    if (wallpaperStarted && wallpaperWindow && !wallpaperWindow.isDestroyed()) {
        if (!wallpaperWindow.isVisible()) wallpaperWindow.show();
        wallpaperWindow.focus();
    }
}
function getOverlayWindow() { return overlayWindow; }
function getChatWindow() { return chatWindow; }
function getSettingsWindow() { return settingsWindow; }
function getAsrWindow() { return asrWindow; }

function closeAllWindows() {
    if (asrWindow) { asrWindow.close(); asrWindow = null; }
    if (wallpaperWindow) { wallpaperWindow.close(); wallpaperWindow = null; }
    if (overlayWindow) { overlayWindow.close(); overlayWindow = null; }
    if (chatWindow) { chatWindow.close(); chatWindow = null; }
    if (settingsWindow) { settingsWindow.close(); settingsWindow = null; }
}

module.exports = {
    createWallpaperWindow,
    createOverlayWindow,
    createSettingsWindow,
    createAsrWindow,
    destroyAsrWindow,
    showChat,
    hideChat,
    isChatVisible,
    isChatFocused,
    getWallpaperWindow,
    focusWallpaperWindow,
    getOverlayWindow,
    getChatWindow,
    getSettingsWindow,
    getAsrWindow,
    closeAllWindows,
    startWallpaper,
    stopWallpaper,
    isWallpaperRunning,
    setWallpaperMode,
    handleWallpaperDrag,
    setPetScale,
    setPetInteractive,
    setFocusChangeCallback
};
