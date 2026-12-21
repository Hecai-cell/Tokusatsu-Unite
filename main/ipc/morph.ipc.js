// morph.ipc.js - 变身相关 IPC（音效库 + 视频库上传/列表/删除/试听 + 变身触发转发）
// 音效统一落到 resources/morph-sounds/，视频落到 resources/morph-videos/，配置中保存文件名；
// 变身触发由覆盖层 → 主进程 → 壁纸窗口：主进程顺带读取音效二进制（base64）一并下发，
// 视频按文件路径下发（壁纸窗口用 file:// 加载，视频体积大不宜 base64）。
const { ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { Events } = require('../../shared/events');
const { getResourcesPath, getMorphSoundsPath, getMorphVideosPath, getDefaultConfigPath } = require('../utils/path-resolver');
const { configManager } = require('../services/config-manager');
const { getWallpaperWindow } = require('../windows');

const SOUND_EXTS = ['.wav', '.mp3', '.ogg', '.flac', '.m4a'];
const VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.mkv'];

/** 根据扩展名推断 MIME（壁纸窗口用 Blob 播放音效） */
function soundMime(filePath) {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    switch (ext) {
        case 'mp3': return 'audio/mpeg';
        case 'ogg': return 'audio/ogg';
        case 'flac': return 'audio/flac';
        case 'm4a': return 'audio/mp4';
        default: return 'audio/wav';
    }
}

/** 列出音效库文件名（排序） */
function listSoundFiles() {
    const dir = getMorphSoundsPath();
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter(f => SOUND_EXTS.includes(path.extname(f).toLowerCase()))
        .sort();
}

/** 列出变身动画视频库文件名（排序） */
function listVideoFiles() {
    const dir = getMorphVideosPath();
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter(f => VIDEO_EXTS.includes(path.extname(f).toLowerCase()))
        .sort();
}

/** 从默认源目录恢复文件到目标目录（覆盖同名、补齐缺失，不删除目标已有文件） */
function restoreFilesFromDefaults(defaultDir, targetDir) {
    if (!fs.existsSync(defaultDir)) return;
    fs.mkdirSync(targetDir, { recursive: true });
    for (const name of fs.readdirSync(defaultDir)) {
        const src = path.join(defaultDir, name);
        if (!fs.statSync(src).isFile()) continue;
        fs.copyFileSync(src, path.join(targetDir, name));
    }
}

/** 运行目录为空时，从内置默认源初始化音效/视频库（保证开箱即用；已有文件则不覆盖） */
function ensureDefaultMorphAssets() {
    const defaultsDir = path.join(getResourcesPath(), 'defaults');
    try {
        if (listSoundFiles().length === 0) {
            restoreFilesFromDefaults(path.join(defaultsDir, 'morph-sounds'), getMorphSoundsPath());
        }
        if (listVideoFiles().length === 0) {
            restoreFilesFromDefaults(path.join(defaultsDir, 'morph-videos'), getMorphVideosPath());
        }
    } catch (e) {
        console.warn('[Morph] 初始化默认音效/视频库失败:', e.message);
    }
}

/**
 * 触发变身：读取音效二进制（base64）与视频文件路径并转发到壁纸窗口。
 * 供覆盖层台词触发 / 设置页预览 / LLM 短路（用户说出台词直接变身，不调 LLM）共用。
 */
function dispatchMorph(morph) {
    const win = getWallpaperWindow();
    if (!win || win.isDestroyed()) return;

    let soundBase64 = null;
    let soundMimeType = null;
    if (morph && morph.sound) {
        const safeName = path.basename(String(morph.sound));
        const filePath = path.join(getMorphSoundsPath(), safeName);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            try {
                soundBase64 = fs.readFileSync(filePath).toString('base64');
                soundMimeType = soundMime(filePath);
            } catch (e) {
                console.warn('[Morph] 读取音效失败:', e.message);
            }
        }
    }

    // 变身动画视频：下发文件路径（壁纸窗口用 file:// 加载播放，变亮混合模式叠加）
    let videoPath = null;
    if (morph && morph.animation) {
        const safeName = path.basename(String(morph.animation));
        const filePath = path.join(getMorphVideosPath(), safeName);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            videoPath = filePath;
        }
    }

    win.webContents.send(Events.MORPH_TRIGGER, { morph, soundBase64, soundMime: soundMimeType, videoPath });
}

/**
 * 注册变身相关 IPC
 */
function registerMorphIPC() {
    // 首次运行（运行目录为空）时，从内置默认源初始化音效/视频库
    ensureDefaultMorphAssets();

    // 上传变身音效：复制到 resources/morph-sounds/，返回文件名
    ipcMain.handle(Events.MORPH_UPLOAD_SOUND, async (event, filePath) => {
        try {
            if (!filePath || !fs.existsSync(filePath)) {
                return { success: false, error: '文件不存在' };
            }
            const ext = path.extname(filePath).toLowerCase();
            if (!SOUND_EXTS.includes(ext)) {
                return { success: false, error: '不支持的音频格式: ' + ext };
            }

            const dir = getMorphSoundsPath();
            fs.mkdirSync(dir, { recursive: true });
            const fileName = path.basename(filePath);
            const destPath = path.join(dir, fileName);
            fs.copyFileSync(filePath, destPath);

            console.log(`[Morph] 变身音效已上传: ${destPath}`);
            return { success: true, name: fileName, path: destPath };
        } catch (error) {
            console.error('[Morph] 上传变身音效失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 列出变身音效库
    ipcMain.handle(Events.MORPH_LIST_SOUNDS, async () => {
        try {
            const dir = getMorphSoundsPath();
            fs.mkdirSync(dir, { recursive: true });
            return { success: true, sounds: listSoundFiles(), dir };
        } catch (error) {
            return { success: false, error: error.message, sounds: [] };
        }
    });

    // 删除变身音效
    ipcMain.handle(Events.MORPH_DELETE_SOUND, async (event, name) => {
        try {
            const safeName = (name && typeof name === 'string') ? path.basename(name) : '';
            if (!safeName) return { success: false, error: '未指定音效名称' };
            const filePath = path.join(getMorphSoundsPath(), safeName);
            if (!fs.existsSync(filePath)) {
                return { success: false, error: '音效文件不存在: ' + safeName };
            }
            fs.unlinkSync(filePath);
            console.log(`[Morph] 已删除变身音效: ${safeName}`);
            return { success: true, name: safeName };
        } catch (error) {
            console.error('[Morph] 删除变身音效失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 试听变身音效：读取二进制为 dataURL（设置页 <audio> 预览用）
    ipcMain.handle(Events.MORPH_PLAY_SOUND, async (event, name) => {
        try {
            const safeName = (name && typeof name === 'string') ? path.basename(name) : '';
            if (!safeName) return { success: false, error: '未指定音效名称' };
            const filePath = path.join(getMorphSoundsPath(), safeName);
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
                return { success: false, error: '音效文件不存在: ' + safeName };
            }
            const buffer = fs.readFileSync(filePath);
            const dataUrl = `data:${soundMime(filePath)};base64,${buffer.toString('base64')}`;
            return { success: true, name: safeName, dataUrl };
        } catch (error) {
            console.error('[Morph] 试听变身音效失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 上传变身动画视频：复制到 resources/morph-videos/，返回文件名
    ipcMain.handle(Events.MORPH_UPLOAD_VIDEO, async (event, filePath) => {
        try {
            if (!filePath || !fs.existsSync(filePath)) {
                return { success: false, error: '文件不存在' };
            }
            const ext = path.extname(filePath).toLowerCase();
            if (!VIDEO_EXTS.includes(ext)) {
                return { success: false, error: '不支持的视频格式: ' + ext };
            }
            const dir = getMorphVideosPath();
            fs.mkdirSync(dir, { recursive: true });
            const fileName = path.basename(filePath);
            const destPath = path.join(dir, fileName);
            fs.copyFileSync(filePath, destPath);
            console.log(`[Morph] 变身动画视频已上传: ${destPath}`);
            return { success: true, name: fileName, path: destPath };
        } catch (error) {
            console.error('[Morph] 上传变身动画视频失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 列出变身动画视频库
    ipcMain.handle(Events.MORPH_LIST_VIDEOS, async () => {
        try {
            const dir = getMorphVideosPath();
            fs.mkdirSync(dir, { recursive: true });
            return { success: true, videos: listVideoFiles(), dir };
        } catch (error) {
            return { success: false, error: error.message, videos: [] };
        }
    });

    // 删除变身动画视频
    ipcMain.handle(Events.MORPH_DELETE_VIDEO, async (event, name) => {
        try {
            const safeName = (name && typeof name === 'string') ? path.basename(name) : '';
            if (!safeName) return { success: false, error: '未指定视频名称' };
            const filePath = path.join(getMorphVideosPath(), safeName);
            if (!fs.existsSync(filePath)) {
                return { success: false, error: '视频文件不存在: ' + safeName };
            }
            fs.unlinkSync(filePath);
            console.log(`[Morph] 已删除变身动画视频: ${safeName}`);
            return { success: true, name: safeName };
        } catch (error) {
            console.error('[Morph] 删除变身动画视频失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 恢复变身默认：从内置默认源恢复音效库 + 视频库文件，并恢复变身台本为默认
    ipcMain.handle(Events.MORPH_RESTORE_DEFAULTS, async () => {
        try {
            const defaultsDir = path.join(getResourcesPath(), 'defaults');
            restoreFilesFromDefaults(path.join(defaultsDir, 'morph-sounds'), getMorphSoundsPath());
            restoreFilesFromDefaults(path.join(defaultsDir, 'morph-videos'), getMorphVideosPath());

            // 恢复变身台本为默认（读默认配置模板）
            let morphs = [];
            const defaultCfgPath = getDefaultConfigPath();
            if (fs.existsSync(defaultCfgPath)) {
                const def = JSON.parse(fs.readFileSync(defaultCfgPath, 'utf8'));
                morphs = (def.character && def.character.morphs) || [];
            }
            const config = configManager.get();
            if (!config.character) config.character = {};
            config.character.morphs = JSON.parse(JSON.stringify(morphs));
            configManager.save(config);

            console.log('[Morph] 已恢复变身默认（音效 + 视频 + 台本）');
            return { success: true, morphs, sounds: listSoundFiles(), videos: listVideoFiles() };
        } catch (error) {
            console.error('[Morph] 恢复变身默认失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 变身触发：覆盖层 → 主进程 → 壁纸窗口（主进程读取音效二进制 + 视频路径一并下发）
    ipcMain.on(Events.MORPH_TRIGGER, (event, morph) => dispatchMorph(morph));
}

module.exports = { registerMorphIPC, dispatchMorph };
