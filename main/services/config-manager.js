// config-manager.js - 配置文件管理（单例）
const fs = require('fs');
const path = require('path');
const {
    getConfigPath,
    getDefaultConfigPath,
    getPetImagesPath,
    getWallpaperImagesPath,
    getFontsUploadsPath,
    getMorphSoundsPath,
    getMorphVideosPath,
    getResourcesPath
} = require('../utils/path-resolver');

let _config = null;

/**
 * 深度合并对象（默认配置 + 用户配置）
 */
function deepMerge(target, source) {
    const result = { ...target };
    for (const key of Object.keys(source)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
            result[key] = deepMerge(target[key] || {}, source[key]);
        } else {
            result[key] = source[key];
        }
    }
    return result;
}

/**
 * 旧配置迁移：GPT-SoVITS → IndexTTS 2.5
 * 旧版 config.json 的 tts 指向 5000 端口并保存 ckpt/pth 路径，
 * 这些字段对 IndexTTS 无效，升级后需归一化，避免仍连旧服务。
 */
function migrateLegacyTTS(config) {
    const tts = config && config.character && config.character.tts;
    if (tts && typeof tts === 'object') {
        tts.engine = 'indextts';
        if (!tts.localUrl || /:5000($|\/)/.test(String(tts.localUrl))) {
            tts.localUrl = 'http://127.0.0.1:9005';
        }
        delete tts.localModelPath;
        delete tts.localSovitsPath;
        delete tts.gptPath;
        delete tts.sovitsPath;
        if (!tts.referAudioName && tts.referAudioPath) {
            tts.referAudioName = path.basename(String(tts.referAudioPath));
        }
        if (!tts.textLanguage) tts.textLanguage = 'auto';
    }
    if (config && config.services && config.services.tts_port !== 9005) {
        config.services.tts_port = 9005;
    }
    return config;
}

/**
 * 加载配置：先读默认配置，再合并用户配置
 */
function load() {
    // 加载默认配置
    let defaultConfig = {};
    try {
        const defaultPath = getDefaultConfigPath();
        if (fs.existsSync(defaultPath)) {
            defaultConfig = JSON.parse(fs.readFileSync(defaultPath, 'utf8'));
        }
    } catch (e) {
        console.error('加载默认配置失败:', e);
    }

    // 加载用户配置
    let userConfig = {};
    try {
        const configPath = getConfigPath();
        if (fs.existsSync(configPath)) {
            userConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        } else {
            // 首次运行：把默认配置写入用户配置文件
            fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2), 'utf8');
            userConfig = { ...defaultConfig };
        }
    } catch (e) {
        console.error('加载用户配置失败:', e);
    }

    _config = migrateLegacyTTS(deepMerge(defaultConfig, userConfig));
    resolvePetImageDefaults(_config);
    ensureUserAssets();
    return _config;
}

/**
 * 终端「特定文件」默认值：图1 底层机身 = resources/pet/pet-frame.png，
 * 图2 上层屏幕角色 = resources/pet/pet-screen.png；
 * 第二形态（终端变身形态）图1/图2 = resources/pet/pet-form2-frame.png / pet-form2-screen.png。
 * 用户未选择时自动指向内置文件，保证终端开箱可用（打包后同样有效）。
 */
function resolvePetImageDefaults(config) {
    if (!config) return;
    if (!config.wallpaper) config.wallpaper = {};
    const petDir = getPetImagesPath();
    // v1.0.2：路径为空「或已失效（指向的文件不存在）」时回退到 userData/pet 内置文件，
    // 修复便携版把临时 resources 绝对路径固化进 config 导致重启后图丢失的问题。
    if (!config.wallpaper.petBaseImagePath || !fs.existsSync(config.wallpaper.petBaseImagePath)) {
        config.wallpaper.petBaseImagePath = path.join(petDir, 'pet-frame.png');
    }
    if (!config.wallpaper.petLayerImagePath || !fs.existsSync(config.wallpaper.petLayerImagePath)) {
        config.wallpaper.petLayerImagePath = path.join(petDir, 'pet-screen.png');
    }
    if (!config.wallpaper.petForm2BaseImagePath || !fs.existsSync(config.wallpaper.petForm2BaseImagePath)) {
        config.wallpaper.petForm2BaseImagePath = path.join(petDir, 'pet-form2-frame.png');
    }
    if (!config.wallpaper.petForm2LayerImagePath || !fs.existsSync(config.wallpaper.petForm2LayerImagePath)) {
        config.wallpaper.petForm2LayerImagePath = path.join(petDir, 'pet-form2-screen.png');
    }
}

/**
 * 复制目录下所有文件到目标目录（不覆盖已有文件）
 */
function mergeFiles(srcDir, destDir) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });
    for (const name of fs.readdirSync(srcDir)) {
        const src = path.join(srcDir, name);
        if (!fs.statSync(src).isFile()) continue;
        const dest = path.join(destDir, name);
        if (!fs.existsSync(dest)) {
            fs.copyFileSync(src, dest);
        }
    }
}

/**
 * 确保用户数据目录初始化（v1.0.1）
 * 壁纸/音效/视频/字体库已迁到 userData（便携版 resources 是临时目录会丢数据）。
 * - 壁纸库：目录为空时从内置默认壁纸（resources/wallpaper-images）复制，保证开箱即用
 * - 音效/视频库：由 morph.ipc 的 ensureDefaultMorphAssets 负责（从 resources/defaults 初始化），这里只做旧数据迁移
 * - 字体库：确保目录存在
 * - 旧数据迁移：把旧位置（resources 下）用户上传的文件合并到 userData（升级场景，不覆盖已有）
 */
function ensureUserAssets() {
    try {
        // 1. 壁纸库：目录为空时从内置默认壁纸复制
        const wallDir = getWallpaperImagesPath();
        fs.mkdirSync(wallDir, { recursive: true });
        const wallFiles = fs.readdirSync(wallDir).filter(f => f[0] !== '.');
        if (wallFiles.length === 0) {
            mergeFiles(path.join(getResourcesPath(), 'wallpaper-images'), wallDir);
        }

        // 1.5 壁纸默认值：imagePath 为空、或指向已不存在的文件（旧 resources 路径升级场景）时，
        //     回退到内置默认壁纸 userData/wallpapers/x.png，保证开箱即用
        if (!_config.wallpaper) _config.wallpaper = {};
        const cur = _config.wallpaper.imagePath;
        const defaultWall = path.join(wallDir, 'x.png');
        if ((!cur || typeof cur !== 'string' || !fs.existsSync(cur)) && fs.existsSync(defaultWall)) {
            _config.wallpaper.imagePath = defaultWall;
        }

        // 2. 字体库：确保目录存在
        fs.mkdirSync(getFontsUploadsPath(), { recursive: true });

        // 2.5 桌宠图片：目录为空时从内置 pet 图片复制（resources/pet → userData/pet）
        const petDir = getPetImagesPath();
        fs.mkdirSync(petDir, { recursive: true });
        const petFiles = fs.readdirSync(petDir).filter(f => f[0] !== '.');
        if (petFiles.length === 0) {
            mergeFiles(path.join(getResourcesPath(), 'pet'), petDir);
        }

        // 3. 旧数据迁移（升级场景）：把 resources 下用户上传的音效/视频/字体合并到 userData
        const resDir = getResourcesPath();
        mergeFiles(path.join(resDir, 'morph-sounds'), getMorphSoundsPath());
        mergeFiles(path.join(resDir, 'morph-videos'), getMorphVideosPath());
        mergeFiles(path.join(resDir, 'fonts'), getFontsUploadsPath());
    } catch (e) {
        console.warn('[Config] 初始化用户资产目录失败:', e.message);
    }
}

/**
 * 获取当前配置（如果未加载则先加载）
 */
function get() {
    if (!_config) {
        return load();
    }
    return _config;
}

/**
 * 保存配置
 */
function save(newConfig) {
    _config = newConfig;
    const configPath = getConfigPath();

    // 创建备份
    if (fs.existsSync(configPath)) {
        const backupPath = configPath + '.bak';
        fs.copyFileSync(configPath, backupPath);
    }

    fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf8');
    return true;
}

/**
 * 更新配置的某个部分
 */
function update(partialConfig) {
    const current = get();
    const merged = deepMerge(current, partialConfig);
    save(merged);
    return merged;
}

const configManager = { load, get, save, update };
module.exports = { configManager };
