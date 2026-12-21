// services.ipc.js - AI 服务管理 IPC（控制台窗口 → 主进程）
const { ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const { Events } = require('../../shared/events');
const serviceManager = require('../services/service-manager');
const { configManager } = require('../services/config-manager');

/**
 * 注册 AI 服务管理 IPC
 */
function registerServicesIPC(cancelWallpaperStartup) {
    // 启动服务：name 为服务键（asr/tts/bert）或 'all'
    ipcMain.handle(Events.SERVICES_START, async (event, name) => {
        try {
            if (name === 'all') {
                const results = await serviceManager.startAllServices();
                return { success: true, results };
            }
            const result = await serviceManager.startService(name);
            return { success: result.ok, ...result };
        } catch (error) {
            console.error('[Services IPC] 启动失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 停止服务：name 为服务键或 'all'
    ipcMain.handle(Events.SERVICES_STOP, async (event, name) => {
        try {
            if (name === 'all') {
                cancelWallpaperStartup();
                serviceManager.stopAllServices();
                return { success: true };
            }
            const result = serviceManager.stopService(name);
            if (result.ok) cancelWallpaperStartup();
            return result;
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 查询全部服务状态
    ipcMain.handle(Events.SERVICES_GET_STATUS, async () => {
        try {
            const status = await serviceManager.getStatus();
            return { success: true, services: status };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // AI 服务包完整性检查（设置页提示缺失组件）
    ipcMain.handle('ai-services:check', async () => {
        try {
            return { success: true, ...serviceManager.getAIServicesStatus() };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 打开 AI 服务目录（方便用户放置/查看 AI 服务包）
    ipcMain.handle('ai-services:open-dir', async () => {
        try {
            const dir = serviceManager.getAIRoot();
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            const result = await shell.openPath(dir);
            return { success: true, dir, error: result || '' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 选择 AI 服务目录（用户解压 ai-services 到的位置，保存到配置后立即生效）
    ipcMain.handle('ai-services:select-dir', async () => {
        try {
            const result = await dialog.showOpenDialog({
                title: '选择 ai-services 文件夹',
                properties: ['openDirectory']
            });
            if (result.canceled || !result.filePaths || !result.filePaths[0]) {
                return { success: false, canceled: true };
            }
            const dir = result.filePaths[0];
            const cfg = configManager.get();
            cfg.aiServicesPath = dir;
            configManager.save(cfg);
            return { success: true, dir };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 等待指定服务就绪（启动壁纸联动）
    ipcMain.handle('services:wait-running', async (event, names, timeoutMs) => {
        try {
            const result = await serviceManager.waitUntilRunning(names || ['asr', 'tts'], timeoutMs || 480000);
            return { success: true, ...result };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}

module.exports = { registerServicesIPC };
