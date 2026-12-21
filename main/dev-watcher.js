// dev-watcher.js - 开发模式源码监视器
// 目的：改代码后无需手动重启，避免「跑的一直是旧进程」。
// 规则（防抖 500ms，Windows 下 fs.watch recursive 可用）：
//   renderer/** 变更         → 只刷新所有渲染窗口（主进程不重启，最快）
//   main/preload/shared 变更 → app.relaunch() 彻底重启（preload 必须重启才生效）
// 打包后（app.isPackaged）不启用。

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

let watchers = [];
let debounceTimer = null;

function startDevWatcher({ onBeforeRestart } = {}) {
    if (app.isPackaged) return;

    const root = app.getAppPath();
    const watchDirs = [
        { dir: path.join(root, 'renderer'), kind: 'renderer' },
        { dir: path.join(root, 'main'), kind: 'restart' },
        { dir: path.join(root, 'preload'), kind: 'restart' },
        { dir: path.join(root, 'shared'), kind: 'restart' }
    ];

    for (const { dir, kind } of watchDirs) {
        if (!fs.existsSync(dir)) continue;
        try {
            const watcher = fs.watch(dir, { recursive: true }, (eventType, filename) => {
                if (!filename) return;
                // 忽略临时/非代码文件
                if (/\.(js|json|html|css)$/.test(filename) === false) return;
                schedule(kind, path.join(dir, filename));
            });
            watchers.push(watcher);
        } catch (e) {
            console.warn('[DevWatcher] 监视失败:', dir, e.message);
        }
    }

    console.log('[DevWatcher] 已启用：renderer 改动自动刷新，main/preload/shared 改动自动重启');

    function schedule(kind, file) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => applyChange(kind, file), 500);
    }

    function applyChange(kind, file) {
        console.log(`[DevWatcher] 检测到变更（${kind}）: ${path.relative(root, file)}`);
        if (kind === 'renderer') {
            // 刷新全部存活的渲染窗口
            for (const win of BrowserWindow.getAllWindows()) {
                if (!win.isDestroyed()) {
                    try { win.webContents.reloadIgnoringCache(); } catch (e) { /* 忽略 */ }
                }
            }
        } else {
            try { onBeforeRestart && onBeforeRestart(); } catch (e) { /* 忽略 */ }
            app.relaunch();
            app.exit(0);
        }
    }
}

module.exports = { startDevWatcher };
