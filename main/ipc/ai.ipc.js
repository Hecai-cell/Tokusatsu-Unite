// ai.ipc.js - AI 对话/TTS 相关 IPC 处理器（薄适配层）
// 职责收敛为：IPC 收发 + 把 core 编排器(AIOrchestrator)输出的事件转发到各窗口。
// AI 链路本身（记忆注入/压缩/LLM流式/TTS触发/翻译/记忆提取/心情）全部在 core/ 层，
// 这里不再直接 import LLMRouter，也不再持有 conversationHistory。
//
// 消息分发：
//   聊天弹窗(chatWindow)  ← 流式 chunk/end/翻译/错误（渲染对话气泡）
//   覆盖层(overlayWindow) ← 流式 chunk/end/翻译/错误（渲染全屏字幕）
//   壁纸窗口(wallpaperWindow) ← TTS 音频（播放 + 音频能量联动亮度）
const { ipcMain, app, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Events } = require('../../shared/events');
const { configManager } = require('../services/config-manager');
const { getOverlayWindow, getChatWindow, getWallpaperWindow, getSettingsWindow } = require('../windows');
const { synthesize: synthesizeTTS } = require('../services/tts-service');
const { AIOrchestrator } = require('../../core/ai-orchestrator');
const { dispatchMorph } = require('./morph.ipc');
const axios = require('axios');

let orchestrator = null;

/** 给聊天窗 + 覆盖层广播同一事件 */
function broadcastToChatAndOverlay(event, payload) {
    const chat = getChatWindow();
    const overlay = getOverlayWindow();
    if (chat && !chat.isDestroyed()) chat.webContents.send(event, payload);
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send(event, payload);
}

/** 图片文件 → base64 dataURL（多模态视觉理解用） */
function fileToDataUrl(filePath) {
    const mimeMap = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
        '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp'
    };
    const mime = mimeMap[path.extname(filePath).toLowerCase()] || 'image/png';
    const buffer = fs.readFileSync(filePath);
    return `data:${mime};base64,${buffer.toString('base64')}`;
}

/**
 * 短路判断：用户消息命中「变身台词」时，直接触发变身（含音效/RGB/视效/视频），
 * 跳过 LLM 对话（不再生成回复）。返回是否命中。
 */
function triggerShortcut(text) {
    if (!text) return false;

    const config = configManager.get();
    const character = config?.character;
    if (!character) return false;

    let hit = false;

    // 变身（morphs）：命中任一台词 → 直接变身（含音效/RGB/视效/视频）
    const morphs = character.morphs || [];
    for (const morph of morphs) {
        if (morph.enabled === false) continue;
        const keywords = morph.keywords || [];
        if (!keywords.length) continue;
        if (!keywords.some(k => k && text.includes(k))) continue;
        hit = true;
        dispatchMorph(morph);
        // 不 break：同一句话可能同时命中多个变身
    }

    return hit;
}

/**
 * 懒创建 AI 编排器单例，并把 core 事件转发到桌面窗口。
 * 依赖注入：core 不 import electron，所有「碰窗口/碰 Electron」的职责由这里提供。
 */
function getOrchestrator() {
    if (orchestrator) return orchestrator;

    const userDataDir = app.getPath('userData');
    orchestrator = new AIOrchestrator({
        getConfig: () => configManager.get(),
        ttsSynthesize: (text, ttsConfig) => synthesizeTTS(text, ttsConfig),
        openUrl: (url) => shell.openExternal(url).then(() => ({ success: true })),
        memoryFilePath: path.join(userDataDir, 'memory.json'),
        moodFilePath: path.join(userDataDir, 'mood.json'),
        scheduleFilePath: path.join(userDataDir, 'schedule.json')
    });

    orchestrator.on('chunk', chunk => broadcastToChatAndOverlay(Events.AI_RESPONSE_CHUNK, chunk));
    orchestrator.on('end', data => broadcastToChatAndOverlay(Events.AI_RESPONSE_END, data));
    orchestrator.on('translation', data => broadcastToChatAndOverlay(Events.AI_TRANSLATION, data));
    orchestrator.on('mood', mood => {
        broadcastToChatAndOverlay(Events.MOOD_CHANGED, mood);
        const settings = getSettingsWindow();
        if (settings && !settings.isDestroyed()) settings.webContents.send(Events.MOOD_CHANGED, mood);
    });
    orchestrator.on('error', err => broadcastToChatAndOverlay(Events.AI_ERROR, err));
    orchestrator.on('tool-call', call => broadcastToChatAndOverlay(Events.TOOL_CALL, call));
    orchestrator.on('tool-result', data => broadcastToChatAndOverlay(Events.TOOL_RESULT, data));
    orchestrator.on('tts-audio', ({ audioBase64 }) => {
        const wallpaper = getWallpaperWindow();
        if (wallpaper && !wallpaper.isDestroyed()) {
            wallpaper.webContents.send(Events.TTS_AUDIO, { audioBase64 });
        } else {
            broadcastToChatAndOverlay(Events.AI_ERROR, { message: '壁纸未运行，语音不可用' });
        }
    });

    return orchestrator;
}

/**
 * 注册 AI 相关 IPC
 */
function registerAIIPC() {
    // 发送消息给 LLM（聊天窗打字 / 覆盖层 ASR 共用）
    ipcMain.handle(Events.AI_SEND_MESSAGE, async (event, payload) => {
        const { text = '', images = [] } = (payload && typeof payload === 'object') ? payload : { text: payload };
        // 图片文件路径 → base64 dataURL，随消息一起交给 LLM 做视觉理解
        const dataUrls = (Array.isArray(images) ? images : [])
            .filter(p => p && typeof p === 'string')
            .map(p => fileToDataUrl(p));

        // 用户消息回显（表现层职责，core 不感知窗口来源）
        const chatWin = getChatWindow();
        const overlayWin = getOverlayWindow();
        const fromChatWindow = !!(chatWin && !chatWin.isDestroyed() &&
            event.sender === chatWin.webContents);
        if (overlayWin && !overlayWin.isDestroyed()) {
            overlayWin.webContents.send(Events.AI_USER_MESSAGE, { text });
        }
        if (!fromChatWindow && chatWin && !chatWin.isDestroyed()) {
            chatWin.webContents.send(Events.AI_USER_MESSAGE, { text });
        }

        // 短路：命中变身台词 → 直接触发变身，不调用 LLM
        if (triggerShortcut(text)) {
            console.log('[AI] 命中变身台词，跳过 LLM:', text);
            // 通知聊天窗/覆盖层本次回复已结束（空回复），避免聊天窗 typing 点一直转
            broadcastToChatAndOverlay(Events.AI_RESPONSE_END, { fullText: '' });
            return { success: true, fullText: '', shortcut: true };
        }

        try {
            const fullText = await getOrchestrator().sendMessage(text, dataUrls);
            return { success: true, fullText };
        } catch (error) {
            // core 已在失败时 emit 'error'，这里不再重复广播
            return { success: false, error: error.message };
        }
    });

    // 对话历史（聊天窗首次加载 / 崩溃重载后同步气泡；语音与打字共用同一份历史）
    ipcMain.handle(Events.AI_HISTORY_GET, async () => ({
        success: true,
        history: getOrchestrator().getHistory()
    }));

    // TTS 合成请求（渲染层手动触发入口；主链路已由 core 在 LLM 流结束后自动触发）
    ipcMain.handle(Events.TTS_REQUEST, async (event, text) => {
        return getOrchestrator().synthesizeAndPlay(text);
    });

    // 设置页「测试合成」：用页面当前配置临时合成一句，返回 dataURL 直接试听（不写磁盘）
    ipcMain.handle(Events.TTS_TEST, async (event, ttsConfig) => {
        try {
            const text = '你好，这是云端语音合成测试，听到这段声音说明配置成功。';
            const base64 = await synthesizeTTS(text, ttsConfig || {});
            const buf = Buffer.from(base64, 'base64');
            let mime = 'audio/wav';
            if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
                mime = 'audio/mpeg'; // ID3
            } else if (buf.length >= 2 && buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) {
                mime = 'audio/mpeg'; // MP3 frame sync
            } else if (buf.length >= 4 && buf[0] === 0x4F && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
                mime = 'audio/ogg';
            }
            return { success: true, dataUrl: `data:${mime};base64,${base64}` };
        } catch (e) {
            console.error('[TTS] 测试合成失败:', e.message);
            return { success: false, error: e.message };
        }
    });

    // 壁纸窗口音频真正开始播放 → 覆盖层同步显示字幕（TTS_START）
    ipcMain.on(Events.TTS_PLAYBACK_STARTED, () => {
        const overlay = getOverlayWindow();
        if (!overlay || overlay.isDestroyed() || overlay.webContents.isDestroyed()) return;
        try {
            overlay.webContents.send(Events.TTS_START);
        } catch (e) { /* 应用退出时窗口可能正在销毁，忽略 */ }
    });

    // 壁纸窗口播放完毕 → 通知覆盖层结束状态（亮度已在壁纸窗口本地复位）
    ipcMain.on(Events.TTS_PLAYBACK_DONE, () => {
        const overlay = getOverlayWindow();
        if (!overlay || overlay.isDestroyed() || overlay.webContents.isDestroyed()) return;
        try {
            overlay.webContents.send(Events.TTS_END);
        } catch (e) { /* 应用退出时窗口可能正在销毁，忽略 */ }
    });

    // 拉取平台可用模型列表（用户填 api_url + api_key 后自动获取并选择）
    // 依次尝试 OpenAI / Anthropic / Gemini 三种协议（认证头与返回结构不同），
    // 任一命中即返回；全部失败则提示手动填写模型名。
    ipcMain.handle('ai:list-models', async (event, payload) => {
        try {
            const { url, api_key } = payload || {};
            const base = String(url || '').trim().replace(/\/+$/, '');
            if (!/^https?:\/\//i.test(base)) {
                return { success: false, error: '请先填写有效的 API 地址（http/https）' };
            }
            const key = String(api_key || '');

            // 归一化：剥离 /v1、/v1beta 后缀得到根地址；OpenAI/Anthropic 的模型列表挂在 /v1/models
            const root = base.replace(/\/(v1beta|v1)$/i, '');
            const listUrl = /\/v1$/i.test(base) ? base + '/models' : base + '/v1/models';

            const attempts = [
                { label: 'OpenAI', url: listUrl, headers: { 'Authorization': `Bearer ${key}` }, kind: 'openai' },
                { label: 'Anthropic', url: listUrl, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, kind: 'openai' },
                { label: 'Gemini', url: root + '/v1beta/models', headers: { 'x-goog-api-key': key }, kind: 'gemini' }
            ];

            const errors = [];
            for (const attempt of attempts) {
                try {
                    const response = await axios.get(attempt.url, {
                        headers: attempt.headers,
                        timeout: 15000
                    });
                    const models = (attempt.kind === 'gemini')
                        ? (response.data?.models || []).map(m => String(m && m.name || '').replace(/^models\//, '')).filter(Boolean)
                        : (response.data?.data || []).map(m => (typeof m === 'string' ? m : (m && m.id))).filter(Boolean);
                    if (models.length) {
                        return { success: true, protocol: attempt.label, models: [...new Set(models)].sort() };
                    }
                    errors.push(`${attempt.label}: 接口存在但未返回模型`);
                } catch (error) {
                    const status = error.response ? error.response.status : null;
                    if (status === 404 || status === 405) {
                        errors.push(`${attempt.label}: 未提供列表接口 (HTTP ${status})`);
                    } else if (status === 401 || status === 403) {
                        errors.push(`${attempt.label}: 鉴权失败 (HTTP ${status})`);
                    } else {
                        errors.push(`${attempt.label}: ${error.message}`);
                    }
                }
            }

            return {
                success: false,
                error: '无法自动获取模型列表（' + errors.join('；') + '）。请到该平台官网的「模型广场 / 定价页」查看模型名并手动填写。'
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 测试 LLM 连接
    ipcMain.handle('ai:test-connection', async (event, data) => {
        try {
            const { type, config: llmConfig } = data;
            const settings = type === 'local' ? llmConfig.local : llmConfig.cloud;

            const url = settings.api_url.replace(/\/+$/, '') + '/models';
            const response = await axios.get(url, {
                headers: { 'Authorization': `Bearer ${settings.api_key}` },
                timeout: 5000
            });

            if (response.status === 200) {
                return { success: true, models: response.data };
            }
            return { success: false, error: `HTTP ${response.status}` };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 文件选择对话框
    ipcMain.handle('dialog:open-file', async (event, options) => {
        const { dialog } = require('electron');
        const result = await dialog.showOpenDialog({
            title: options.title || '选择文件',
            filters: options.filters || [{ name: '所有文件', extensions: ['*'] }],
            properties: ['openFile']
        });

        if (result.canceled || result.filePaths.length === 0) {
            return { success: false };
        }
        return { success: true, filePath: result.filePaths[0] };
    });
}

function clearHistory() {
    if (orchestrator) orchestrator.clearHistory();
}

module.exports = { registerAIIPC, clearHistory, getOrchestrator };
