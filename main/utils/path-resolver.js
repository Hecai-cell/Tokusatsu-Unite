// path-resolver.js - 开发/打包后路径统一解析
const { app } = require('electron');
const path = require('path');

/**
 * 获取应用根目录
 * 开发模式: 项目目录
 * 打包模式: process.resourcesPath
 */
function getAppRoot() {
    return app.isPackaged ? process.resourcesPath : app.getAppPath();
}

/**
 * 获取资源目录
 */
function getResourcesPath() {
    return app.isPackaged
        ? process.resourcesPath
        : path.join(app.getAppPath(), 'resources');
}

/**
 * 获取配置文件路径
 * 打包后配置文件放在用户数据目录，便于读写
 */
function getConfigPath() {
    return path.join(app.getPath('userData'), 'config.json');
}

/**
 * 获取默认配置文件路径（只读模板）
 */
function getDefaultConfigPath() {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'default-config.json')
        : path.join(app.getAppPath(), 'shared', 'default-config.json');
}

/**
 * 获取壁纸文件夹（userData/wallpapers，用户可直接放入图片）
 * v1.0.1：从 resources 迁到 userData——便携版 resources 是每次运行变化的临时目录，
 * 用户上传的壁纸放进去重启即丢；userData 持久且安装版/便携版通用。
 */
function getWallpaperImagesPath() {
    return path.join(app.getPath('userData'), 'wallpapers');
}

/**
 * 获取终端形象目录（userData/pet：图1 底层机身 + 图2 上层屏幕角色，固定文件名）
 * v1.0.2：从 resources 迁到 userData——便携版 resources 是每次运行变化的临时目录，
 * 内置 pet 图片路径一旦被固化进 config 下次运行即失效；迁到 userData 持久保存。
 */
function getPetImagesPath() {
    return path.join(app.getPath('userData'), 'pet');
}

/**
 * 获取角色上传目录（TTS模型/参考音频）
 */
function getCharacterUploadsPath() {
    return path.join(getResourcesPath(), 'character-uploads');
}

/**
 * 获取字幕字体上传目录（用户上传的本地字体）
 * v1.0.1：从 resources 迁到 userData，保证便携版持久保存。
 */
function getFontsUploadsPath() {
    return path.join(app.getPath('userData'), 'fonts');
}

/**
 * 获取内置预设参考音频目录（随项目分发，用户可直接从预设中挑选 TTS 参考音色）
 */
function getReferenceAudioPresetsPath() {
    return path.join(getResourcesPath(), 'reference-audio');
}

/**
 * 获取变身音效库目录（用户上传的变身触发音效）
 * v1.0.1：从 resources 迁到 userData，保证便携版持久保存。
 */
function getMorphSoundsPath() {
    return path.join(app.getPath('userData'), 'morph-sounds');
}

/**
 * 获取变身动画视频库目录（用户上传的变身触发视频，变亮混合模式叠加）
 * v1.0.1：从 resources 迁到 userData，保证便携版持久保存。
 */
function getMorphVideosPath() {
    return path.join(app.getPath('userData'), 'morph-videos');
}

/**
 * 获取渲染进程文件路径
 */
function getRendererPath(filename) {
    return path.join(app.getAppPath(), 'renderer', filename);
}

/**
 * 获取 preload 脚本路径
 */
function getPreloadPath(name) {
    return path.join(app.getAppPath(), 'preload', `${name}.preload.js`);
}

module.exports = {
    getAppRoot,
    getResourcesPath,
    getConfigPath,
    getDefaultConfigPath,
    getWallpaperImagesPath,
    getPetImagesPath,
    getCharacterUploadsPath,
    getFontsUploadsPath,
    getReferenceAudioPresetsPath,
    getMorphSoundsPath,
    getMorphVideosPath,
    getRendererPath,
    getPreloadPath
};
