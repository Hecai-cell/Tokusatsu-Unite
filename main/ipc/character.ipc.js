// character.ipc.js - 角色设定相关 IPC（IndexTTS 说话人模型/参考音频/字幕字体）
// 角色资源统一落到 IndexTTS 目录：
//   - 参考音频 → <IndexTTS>/voices/（IndexTTS 只认音色库内的文件名）
//   - 说话人 LoRA → <IndexTTS>/runs/exp1_名称/
const { ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { Events } = require('../../shared/events');
const { getWallpaperImagesPath, getFontsUploadsPath, getReferenceAudioPresetsPath } = require('../utils/path-resolver');
const {
    resolveIndexRoot,
    resolveIndexVoicesDir,
    resolveIndexRunsDir
} = require('../services/service-manager');
const { configManager } = require('../services/config-manager');

const AUDIO_EXTS = ['.wav', '.mp3', '.flac', '.m4a', '.ogg'];

// 内置默认壁纸（当前壁纸 x.png），不可删除
const DEFAULT_WALLPAPER_NAME = 'x.png';

/** 把一个说话人 LoRA 目录复制到 IndexTTS 的 runs/exp1_名称 */
function importSpeakerDir(srcDir) {
    const hasAdapter = fs.existsSync(path.join(srcDir, 'adapter_config.json'))
        || fs.existsSync(path.join(srcDir, 'lora_final_ep', 'adapter_config.json'));
    if (!hasAdapter) {
        return { success: false, error: '该目录不是 IndexTTS 说话人模型（缺少 adapter_config.json）' };
    }

    const rawName = path.basename(srcDir).replace(/^exp1_/i, '');
    const speaker = rawName || 'speaker';
    const runsDir = resolveIndexRunsDir();
    fs.mkdirSync(runsDir, { recursive: true });

    const destDir = path.join(runsDir, `exp1_${speaker}`);
    if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
    fs.cpSync(srcDir, destDir, { recursive: true });

    console.log(`[Character] IndexTTS 说话人模型已导入: ${destDir}`);
    return { success: true, name: speaker, dir: destDir };
}

/**
 * 注册角色相关 IPC
 */
function registerCharacterIPC() {
    // 导入 IndexTTS 说话人模型（LoRA 目录）
    ipcMain.handle(Events.CHARACTER_UPLOAD_TTS, async (event, srcDir) => {
        try {
            if (!srcDir || !fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
                return { success: false, error: '目录不存在' };
            }
            return importSpeakerDir(srcDir);
        } catch (error) {
            console.error('[Character] 导入说话人模型失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 打开目录选择框并导入说话人模型
    ipcMain.handle(Events.CHARACTER_IMPORT_SPEAKER, async () => {
        try {
            const result = await dialog.showOpenDialog({
                title: '选择 IndexTTS 说话人模型目录（含 adapter_config.json）',
                properties: ['openDirectory']
            });
            if (result.canceled || !result.filePaths.length) {
                return { success: false, canceled: true };
            }
            return importSpeakerDir(result.filePaths[0]);
        } catch (error) {
            console.error('[Character] 导入说话人模型失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 上传参考音频：复制到 IndexTTS voices/，返回文件名供配置保存
    ipcMain.handle(Events.CHARACTER_UPLOAD_AUDIO, async (event, filePath) => {
        try {
            if (!filePath || !fs.existsSync(filePath)) {
                return { success: false, error: '文件不存在' };
            }
            const ext = path.extname(filePath).toLowerCase();
            if (!AUDIO_EXTS.includes(ext)) {
                return { success: false, error: '不支持的音频格式: ' + ext };
            }

            const voicesDir = resolveIndexVoicesDir();
            fs.mkdirSync(voicesDir, { recursive: true });
            const fileName = path.basename(filePath);
            const destPath = path.join(voicesDir, fileName);
            fs.copyFileSync(filePath, destPath);

            console.log(`[Character] 参考音频已复制到 IndexTTS voices: ${destPath}`);
            return { success: true, path: destPath, name: fileName };
        } catch (error) {
            console.error('[Character] 上传参考音频失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 列出 IndexTTS 说话人模型（default 为底模）
    ipcMain.handle(Events.CHARACTER_LIST_SPEAKERS, async () => {
        try {
            const speakers = ['default'];
            const runsDir = resolveIndexRunsDir();
            if (fs.existsSync(runsDir)) {
                for (const d of fs.readdirSync(runsDir)) {
                    if (!/^exp1_/i.test(d)) continue;
                    const dir = path.join(runsDir, d);
                    if (fs.existsSync(path.join(dir, 'adapter_config.json'))
                        || fs.existsSync(path.join(dir, 'lora_final_ep', 'adapter_config.json'))) {
                        speakers.push(d.replace(/^exp1_/i, ''));
                    }
                }
            }
            return { success: true, speakers, root: resolveIndexRoot() };
        } catch (error) {
            return { success: false, error: error.message, speakers: ['default'] };
        }
    });

    // 列出 IndexTTS 参考音频库
    ipcMain.handle(Events.CHARACTER_LIST_VOICES, async () => {
        try {
            const voicesDir = resolveIndexVoicesDir();
            fs.mkdirSync(voicesDir, { recursive: true });
            const voices = fs.readdirSync(voicesDir)
                .filter(f => AUDIO_EXTS.includes(path.extname(f).toLowerCase()))
                .sort();
            return { success: true, voices, dir: voicesDir, root: resolveIndexRoot() };
        } catch (error) {
            return { success: false, error: error.message, voices: [] };
        }
    });

    // 列出内置预设参考音频（随项目分发的 resources/reference-audio）
    ipcMain.handle(Events.CHARACTER_LIST_PRESET_VOICES, async () => {
        try {
            const dir = getReferenceAudioPresetsPath();
            if (!fs.existsSync(dir)) return { success: true, voices: [], dir };
            const voices = fs.readdirSync(dir)
                .filter(f => AUDIO_EXTS.includes(path.extname(f).toLowerCase()))
                .sort()
                .map(f => ({ name: f, path: path.join(dir, f) }));
            return { success: true, voices, dir };
        } catch (error) {
            return { success: false, error: error.message, voices: [] };
        }
    });

    // 应用内置预设参考音频：复制到 IndexTTS voices/，返回文件名供配置保存
    ipcMain.handle(Events.CHARACTER_APPLY_PRESET_VOICE, async (event, name) => {
        try {
            if (!name || typeof name !== 'string') {
                return { success: false, error: '未指定预设音频名称' };
            }
            const presetDir = getReferenceAudioPresetsPath();
            const src = path.join(presetDir, name);
            if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
                return { success: false, error: '预设音频不存在: ' + name };
            }
            const ext = path.extname(name).toLowerCase();
            if (!AUDIO_EXTS.includes(ext)) {
                return { success: false, error: '不支持的音频格式: ' + ext };
            }

            const voicesDir = resolveIndexVoicesDir();
            fs.mkdirSync(voicesDir, { recursive: true });
            const destPath = path.join(voicesDir, name);
            fs.copyFileSync(src, destPath);

            console.log(`[Character] 已应用预设参考音频: ${name} → ${destPath}`);
            return { success: true, name };
        } catch (error) {
            console.error('[Character] 应用预设参考音频失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 试听参考音频：读取音频二进制为 dataURL（预设或 IndexTTS 音频库，路径限定在各自目录内）
    ipcMain.handle(Events.CHARACTER_PLAY_VOICE, async (event, payload) => {
        try {
            const { source, name } = (payload && typeof payload === 'object') ? payload : {};
            const safeName = (name && typeof name === 'string') ? path.basename(name) : '';
            if (!safeName) return { success: false, error: '未指定音频名称' };

            let dir;
            if (source === 'preset') {
                dir = getReferenceAudioPresetsPath();
            } else if (source === 'voice') {
                dir = resolveIndexVoicesDir();
            } else {
                return { success: false, error: '未知音频来源' };
            }

            const filePath = path.join(dir, safeName);
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
                return { success: false, error: '音频文件不存在: ' + safeName };
            }

            const buffer = fs.readFileSync(filePath);
            const ext = path.extname(filePath).slice(1).toLowerCase();
            const mime = ext === 'mp3' ? 'audio/mpeg'
                : ext === 'flac' ? 'audio/flac'
                : ext === 'm4a' ? 'audio/mp4'
                : ext === 'ogg' ? 'audio/ogg'
                : 'audio/wav';
            const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
            return { success: true, name: safeName, dataUrl };
        } catch (error) {
            console.error('[Character] 试听参考音频失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 选择壁纸图片（复制到项目 wallpapers 目录）
    ipcMain.handle('wallpaper:select-image', async (event) => {
        const result = await dialog.showOpenDialog({
            title: '选择壁纸图片',
            filters: [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'gif'] }],
            properties: ['openFile']
        });

        if (result.canceled || result.filePaths.length === 0) {
            return { success: false };
        }

        const srcPath = result.filePaths[0];
        const fileName = path.basename(srcPath);
        const destDir = getWallpaperImagesPath();

        if (!fs.existsSync(destDir)) {
            fs.mkdirSync(destDir, { recursive: true });
        }

        const destPath = path.join(destDir, fileName);
        fs.copyFileSync(srcPath, destPath);

        return { success: true, path: destPath };
    });

    // 列出 wallpapers 目录中的图片（壁纸库）
    ipcMain.handle('wallpaper:list-images', async () => {
        try {
            const dir = getWallpaperImagesPath();
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            const exts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.gif'];
            const images = fs.readdirSync(dir)
                .filter(f => exts.includes(path.extname(f).toLowerCase()))
                .sort()
                .map(f => ({ name: f, path: path.join(dir, f) }));
            return { success: true, images, dir };
        } catch (error) {
            console.error('[Character] 列出壁纸失败:', error);
            return { success: false, error: error.message, images: [] };
        }
    });

    // 打开 wallpapers 目录（资源管理器）
    ipcMain.handle('wallpaper:open-folder', async () => {
        try {
            const dir = getWallpaperImagesPath();
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            shell.openPath(dir);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 删除壁纸（内置默认壁纸不可删除）
    ipcMain.handle('wallpaper:delete-image', async (event, imagePath) => {
        try {
            if (!imagePath) {
                return { success: false, error: '未指定壁纸' };
            }
            if (path.basename(imagePath) === DEFAULT_WALLPAPER_NAME) {
                return { success: false, error: '默认壁纸不可删除' };
            }
            if (fs.existsSync(imagePath)) {
                fs.unlinkSync(imagePath);
            }
            // 若删除的是当前使用壁纸，清空引用
            const config = configManager.get();
            if (config && config.wallpaper && config.wallpaper.imagePath === imagePath) {
                config.wallpaper.imagePath = '';
                configManager.save(config);
            }
            return { success: true };
        } catch (error) {
            console.error('[Character] 删除壁纸失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 字幕自定义字体
    // ============================================================

    // 选择本地字体文件并复制到 resources/fonts（.ttf/.otf/.woff/.woff2）
    ipcMain.handle(Events.FONT_UPLOAD, async () => {
        try {
            const result = await dialog.showOpenDialog({
                title: '选择字幕字体文件',
                filters: [{ name: '字体文件', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
                properties: ['openFile']
            });
            if (result.canceled || result.filePaths.length === 0) {
                return { success: false, canceled: true };
            }

            const srcPath = result.filePaths[0];
            const fontsDir = getFontsUploadsPath();
            if (!fs.existsSync(fontsDir)) fs.mkdirSync(fontsDir, { recursive: true });

            const destPath = path.join(fontsDir, path.basename(srcPath));
            fs.copyFileSync(srcPath, destPath);
            console.log('[Font] 字体已上传:', destPath);
            // 返回字体二进制 dataURL，供渲染层 FontFace 直接加载（无需 file:// 权限）
            const buffer = fs.readFileSync(destPath);
            const ext = path.extname(destPath).slice(1).toLowerCase();
            const mime = ext === 'otf' ? 'font/otf'
                : ext === 'woff' ? 'font/woff'
                : ext === 'woff2' ? 'font/woff2'
                : 'font/ttf';
            const dataUrl = `data:${mime};charset=utf-8;base64,${buffer.toString('base64')}`;
            return { success: true, path: destPath, fileName: path.basename(srcPath), dataUrl };
        } catch (error) {
            console.error('[Font] 字体上传失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 读取已保存字体路径的二进制（覆盖层启动时按配置加载自定义字体）
    ipcMain.handle(Events.FONT_READ_BUFFER, async (event, fontPath) => {
        try {
            if (!fontPath || !fs.existsSync(fontPath)) {
                return { success: false, error: '字体文件不存在' };
            }
            const buffer = fs.readFileSync(fontPath);
            const ext = path.extname(fontPath).slice(1).toLowerCase();
            const mime = ext === 'otf' ? 'font/otf'
                : ext === 'woff' ? 'font/woff'
                : ext === 'woff2' ? 'font/woff2'
                : 'font/ttf';
            const dataUrl = `data:${mime};charset=utf-8;base64,${buffer.toString('base64')}`;
            return { success: true, dataUrl };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}

module.exports = { registerCharacterIPC };
