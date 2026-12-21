// features.ipc.js - 功能模块 IPC（记忆/日程/心情/搜索/网页/图片）
// 这些功能除「记忆内置常开」外，其余可通过 config.features 关停启用。
// 数据访问统一走 core 编排器暴露的共享实例，避免多实例数据不同步。
const { ipcMain, app, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Events } = require('../../shared/events');
const { getOrchestrator } = require('./ai.ipc');

/** 是否启用某功能（默认启用；记忆始终启用） */
function featureEnabled(feature) {
    if (feature === 'memory') return true;
    const { configManager } = require('../services/config-manager');
    const features = configManager.get().features || {};
    return features[feature] !== false;
}

/** 图片保存目录 */
function imagesDir() {
    const dir = path.join(app.getPath('userData'), 'images');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function registerFeaturesIPC() {
    // ── 记忆（内置常开）──
    ipcMain.handle(Events.MEMORY_LIST, async () => ({
        success: true,
        memories: getOrchestrator().memoryStore.list()
    }));

    ipcMain.handle(Events.MEMORY_SEARCH, async (event, query) => ({
        success: true,
        memories: getOrchestrator().memoryStore.search(query, 10)
    }));

    ipcMain.handle(Events.MEMORY_ADD, async (event, payload) => {
        const mem = getOrchestrator().memoryStore.add(payload || {});
        return { success: !!mem, memory: mem };
    });

    ipcMain.handle(Events.MEMORY_DELETE, async (event, id) => ({
        success: getOrchestrator().memoryStore.delete(id)
    }));

    ipcMain.handle(Events.MEMORY_CLEAR, async () => {
        getOrchestrator().memoryStore.clear();
        return { success: true };
    });

    // ── 日程 ──
    ipcMain.handle(Events.SCHEDULE_ADD, async (event, payload) => {
        if (!featureEnabled('schedule')) return { success: false, error: '日程功能已关闭' };
        return getOrchestrator().schedule.add(payload || {});
    });

    ipcMain.handle(Events.SCHEDULE_LIST, async () => {
        if (!featureEnabled('schedule')) return { success: true, items: [] };
        return { success: true, items: getOrchestrator().schedule.list() };
    });

    ipcMain.handle(Events.SCHEDULE_SET_DONE, async (event, id, done) => {
        if (!featureEnabled('schedule')) return { success: false, error: '日程功能已关闭' };
        return getOrchestrator().schedule.setDone(id, done);
    });

    ipcMain.handle(Events.SCHEDULE_UPDATE, async (event, id, patch) => {
        if (!featureEnabled('schedule')) return { success: false, error: '日程功能已关闭' };
        return getOrchestrator().schedule.update(id, patch || {});
    });

    ipcMain.handle(Events.SCHEDULE_DELETE, async (event, id) => {
        if (!featureEnabled('schedule')) return { success: false, error: '日程功能已关闭' };
        return getOrchestrator().schedule.delete(id);
    });

    // ── 心情 ──
    ipcMain.handle(Events.MOOD_GET, async () => {
        if (!featureEnabled('mood')) return { success: true, enabled: false };
        return { success: true, enabled: true, ...getOrchestrator().moodEngine.get() };
    });

    // ── 网络搜索 ──
    ipcMain.handle(Events.WEB_SEARCH, async (event, query) => {
        if (!featureEnabled('search')) return { success: false, error: '网络搜索功能已关闭' };
        return getOrchestrator().searchWeb(query);
    });

    // ── 打开网页 ──
    ipcMain.handle(Events.WEB_OPEN_URL, async (event, url) => {
        if (!featureEnabled('web')) return { success: false, error: '打开网页功能已关闭' };
        const target = String(url || '').trim();
        if (!/^https?:\/\//i.test(target)) return { success: false, error: '仅支持 http/https 链接' };
        await shell.openExternal(target);
        return { success: true };
    });

    // ── 图片上传（本地保存 + 展示，不做视觉理解）──
    ipcMain.handle(Events.IMAGE_UPLOAD, async (event) => {
        if (!featureEnabled('image')) return { success: false, error: '图片功能已关闭' };
        const result = await dialog.showOpenDialog({
            title: '选择图片',
            filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
            properties: ['openFile']
        });
        if (result.canceled || result.filePaths.length === 0) {
            return { success: false };
        }
        const src = result.filePaths[0];
        const ext = path.extname(src) || '.png';
        const dest = path.join(imagesDir(), `${Date.now()}-${path.basename(src, ext)}${ext}`);
        fs.copyFileSync(src, dest);
        return { success: true, filePath: dest };
    });

    ipcMain.handle(Events.IMAGE_LIST, async () => {
        const dir = imagesDir();
        const files = fs.existsSync(dir)
            ? fs.readdirSync(dir).filter(f => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f))
            : [];
        return { success: true, images: files.map(f => path.join(dir, f)) };
    });

    ipcMain.handle(Events.IMAGE_DELETE, async (event, filePath) => {
        if (!featureEnabled('image')) return { success: false, error: '图片功能已关闭' };
        const p = String(filePath || '');
        const dir = imagesDir();
        // 只允许删除 images 目录内的文件，防止越权删除
        if (!p.startsWith(dir + path.sep)) return { success: false, error: '非法路径' };
        try {
            if (fs.existsSync(p)) fs.unlinkSync(p);
            return { success: true };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle(Events.IMAGE_OPEN, async (event, filePath) => {
        const p = String(filePath || '');
        if (!p) return { success: false, error: '路径为空' };
        const err = await shell.openPath(p);
        return { success: !err, error: err };
    });
}

module.exports = { registerFeaturesIPC };
