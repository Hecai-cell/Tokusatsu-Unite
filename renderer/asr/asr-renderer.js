// asr-renderer.js - 隐藏采集窗口的控制器
// 只做一件事：接收主进程转发的 T 键 PTT，驱动 AsrController 采集/识别，
// 把识别文本交给主进程（AI 链路），把录音状态与异常提示转发给覆盖层字幕。
// 本窗口永远不可见：即使采集异常，也不会影响壁纸画面与桌面点击。

class AsrBridge {
    constructor() {
        this.asr = null;
        this.isRecording = false;
        this.busy = false;
        this.config = null;
        this.init();
    }

    async init() {
        // PTT 监听最先注册，之后任何初始化异常都不影响按键通路
        window.asrAPI.onPttToggle(() => this.toggleRecording());

        try {
            const result = await window.asrAPI.getConfig();
            if (result && result.success) this.config = result.config;
        } catch (e) {
            console.warn('[ASR] 读取配置失败，使用默认值:', e);
        }

        window.asrAPI.onConfigUpdated((config) => {
            this.config = config;
            const asrCfg = config.asr || {};
            if (this.asr) this.asr.updateConfig({ asrUrl: asrCfg.asr_url, language: asrCfg.language });
        });

        this.setupController();
        console.log('[ASR] 隐藏采集窗口已启动');
    }

    setupController() {
        if (!window.AsrController) {
            console.error('[ASR] asr.js 未加载');
            return;
        }
        const asrCfg = this.config?.asr || {};
        this.asr = new window.AsrController({
            asrUrl: asrCfg.asr_url,
            language: asrCfg.language || 'auto'
        });
        this.asr.initialize().catch((e) => {
            console.warn('[ASR] 常驻采集初始化失败（按 T 时重试）:', e.name || e.message);
        });
    }

    async toggleRecording() {
        if (this.busy) return;

        if (this.config?.asr?.enabled === false) {
            this.notify('语音输入已在设置中关闭');
            return;
        }

        this.busy = true;
        try {
            if (this.isRecording) await this.stopRecording();
            else await this.startRecording();
        } catch (e) {
            console.error('[ASR] 录音流程异常:', e);
            this.resetUI();
            this.notify('语音输入异常: ' + (e.message || e));
        } finally {
            this.busy = false;
        }
    }

    async startRecording() {
        if (!this.asr) this.setupController();
        if (!this.asr) {
            this.notify('语音模块未加载');
            return;
        }

        try {
            await this.asr.initialize();   // 已初始化则瞬时返回；上次失败则重试
            this.asr.startRecording();
        } catch (e) {
            this.resetUI();
            const name = e.name || '';
            const reason = name === 'NotAllowedError' ? '麦克风权限被拒绝，请允许后重试'
                : name === 'NotFoundError' ? '未检测到麦克风设备'
                : name === 'NotReadableError' ? '麦克风被其他程序占用'
                : (e.message || '未知错误');
            this.notify(reason);
            return;
        }

        this.isRecording = true;
        window.asrAPI.setRecordingState(true);
    }

    async stopRecording() {
        if (!this.asr) {
            this.resetUI();
            return;
        }

        // 注意：必须先让 AsrController 完成切片（它依赖 isRecording 标记），
        // 之后再复位 UI —— 提前 resetUI 会把标记清掉，导致永远识别不出内容。
        const result = await this.asr.stopAndRecognize();
        this.resetUI();
        if (!result) return;

        if (result.error) {
            this.notify(`${result.error}（请在控制台 AI 服务页确认 ASR 已运行）`);
            return;
        }
        if (result.tooShort) {
            this.notify('录音太短（不足 0.5 秒），已忽略');
            return;
        }
        if (result.text) {
            console.log('[ASR] 识别结果:', result.text);
            window.asrAPI.sendMessage(result.text).catch((e) => {
                console.error('[ASR] 发送语音文本失败:', e);
                this.notify('发送失败: ' + e.message);
            });
        } else {
            this.notify('未识别到语音内容');
        }
    }

    resetUI() {
        this.isRecording = false;
        if (this.asr) this.asr.isRecording = false;
        window.asrAPI.setRecordingState(false);
    }

    /** 状态提示 → 主进程 → 覆盖层字幕 */
    notify(message) {
        console.warn('[ASR]', message);
        window.asrAPI.notifyASR(message);
    }
}

window.addEventListener('DOMContentLoaded', () => new AsrBridge());
