// overlay.js - 全屏覆盖层逻辑（重做版）
// 职责（仅三件事，不再包含任何聊天框 DOM/焦点逻辑）：
//   1. 全屏字幕（流式日语原文 → 中文翻译替换；支持本地上传字体/字号）
//   2. 语音识别结果/录音状态显示（ASR 采集在隐藏窗口，这里只显示文本与指示器）
//   3. 关键词 → 壁纸特效 / 覆盖层动画
// 窗口本身 focusable:false + 永久鼠标穿透，所有按键由主进程 globalShortcut 转发。
// 注意：不要在本窗口创建 AudioContext / getUserMedia / ScriptProcessor——
// 在透明且不可聚焦的窗口做音频采集会让渲染进程崩溃（0xC0000005），
// 崩溃自愈重载又会重播欢迎语，表现为「字幕死循环」。

class OverlayApp {
    constructor() {
        // DOM
        this.subtitleContainer = document.getElementById('subtitle-container');
        this.subtitleText = document.getElementById('subtitle-text');
        this.recordingIndicator = document.getElementById('recording-indicator');
        this.recordingTimeEl = document.getElementById('recording-time');
        this.recTimer = null;

        // 配置
        this.config = null;

        // 字幕
        this.subtitleTimeout = null;
        this.currentAIResponseText = '';

        // 字幕与语音同步：回复全文暂存，等 TTS 音频真正开始播放时才显示字幕
        this.pendingVoiceText = '';        // 等待随语音显示的回复全文（日语原文）
        this.latestTranslation = null;     // 中文翻译（到达后替换原文显示）
        this.voiceActive = false;          // 语音正在播放
        this.voiceSubtitleShown = false;   // 当前字幕是 AI 回复（可被翻译原地替换）
        this.voiceHideTimer = null;        // 停留期结束标记

        this.init();
    }

    async init() {
        try {
            const result = await window.overlayAPI.getConfig();
            if (result && result.success) this.config = result.config;
        } catch (e) {
            console.error('[Overlay] 加载配置失败:', e);
        }

        // 各模块互相隔离，单个失败不拖垮其余
        const setups = [
            ['字幕样式', () => this.applySubtitleStyle()],
            ['AI响应监听', () => this.setupAIListeners()],
            ['语音字幕监听', () => this.setupVoiceListeners()],
            ['配置更新监听', () => this.setupConfigListener()]
        ];
        for (const [name, fn] of setups) {
            try { fn(); } catch (e) { console.error(`[Overlay] ${name}初始化失败:`, e); }
        }

        // 欢迎语（只播一次：覆盖层崩溃自愈重载后不再重播，避免「字幕死循环」）
        const intro = this.config?.ui?.intro_text;
        let introShown = false;
        try { introShown = sessionStorage.getItem('overlay-intro-shown') === '1'; } catch (e) { /* 忽略 */ }
        if (intro && !introShown) {
            const aiLabel = this.config?.ui?.subtitle_labels?.ai || 'AI';
            this.showSubtitle(`${aiLabel}: ${intro}`, 3500);
            try { sessionStorage.setItem('overlay-intro-shown', '1'); } catch (e) { /* 忽略 */ }
        }

        console.log('[Overlay] 覆盖层已启动');
    }

    // ============================================================
    // 字幕样式（开关 / 字号 / 自定义字体）
    // ============================================================

    /** 按 ui.subtitle 配置应用字号与自定义字体 */
    async applySubtitleStyle() {
        const sub = this.config?.ui?.subtitle || {};

        // 总开关
        if (sub.enabled === false) {
            this.subtitleContainer.classList.remove('visible');
        }

        // 字号
        const size = parseInt(sub.fontSize, 10);
        if (size > 0) this.subtitleText.style.fontSize = size + 'px';

        // 行距（长文本自动压缩用）
        const lineHeight = parseFloat(sub.lineHeight);
        if (isFinite(lineHeight) && lineHeight > 0) {
            this.subtitleText.style.lineHeight = String(lineHeight);
        }

        // 位置（百分比，可在设置页拖动调节）
        this.applySubtitlePosition(sub);

        // 自定义字体：主进程读字体文件 → dataURL → FontFace 注册
        if (sub.fontPath) {
            try {
                const res = await window.overlayAPI.getFontBuffer(sub.fontPath);
                if (res && res.success && res.dataUrl) {
                    const family = sub.fontFamily || 'CustomSubtitleFont';
                    const fontFace = new FontFace(family, `url(${res.dataUrl})`);
                    await fontFace.load();
                    document.fonts.add(fontFace);
                    this.subtitleText.style.fontFamily = `'${family}', 'Microsoft YaHei', sans-serif`;
                    console.log('[Overlay] 自定义字幕字体已加载:', family);
                }
            } catch (e) {
                console.warn('[Overlay] 自定义字体加载失败，回退默认字体:', e.message);
            }
        } else {
            this.subtitleText.style.fontFamily = "'Microsoft YaHei', 'PingFang SC', sans-serif";
        }
    }

    /** 按 ui.subtitle.posX/posY（屏幕百分比）放置字幕，默认底部居中 */
    applySubtitlePosition(sub) {
        const x = Number(sub.posX);
        const y = Number(sub.posY);
        const px = isFinite(x) ? Math.min(98, Math.max(2, x)) : 50;
        const py = isFinite(y) ? Math.min(98, Math.max(2, y)) : 93;
        this.subtitleContainer.style.left = px + '%';
        // 底部锚定：字幕底部位于 posY 百分比处，向上生长，长文本不超出屏幕
        this.subtitleContainer.style.bottom = (100 - py) + '%';
        this.subtitleContainer.style.top = 'auto';
    }

    // ============================================================
    // 字幕显示
    // ============================================================

    /**
     * 显示字幕
     * @param {string} text 文本（空串=立即隐藏）
     * @param {number} duration >0 时定时自动隐藏；0=保持（流式期间）
     */
    showSubtitle(text, duration = 3000) {
        if (this.config?.ui?.subtitle?.enabled === false) return;

        if (this.subtitleTimeout) {
            clearTimeout(this.subtitleTimeout);
            this.subtitleTimeout = null;
        }

        if (!text) {
            this.subtitleContainer.classList.remove('visible');
            return;
        }

        this.subtitleText.textContent = text;
        this.subtitleContainer.classList.add('visible');
        this._autoFitSubtitle();

        if (duration > 0) {
            this.subtitleTimeout = setTimeout(() => {
                this.subtitleContainer.classList.remove('visible');
            }, duration);
        }
    }

    /** 字幕基准字号（配置字号，默认 34，作为压缩上限） */
    _subtitleBaseSize() {
        const size = parseInt(this.config?.ui?.subtitle?.fontSize, 10);
        return size > 0 ? size : 34;
    }

    /** 字幕压缩下限字号（配置 minFontSize，默认 16） */
    _subtitleMinSize() {
        const size = parseInt(this.config?.ui?.subtitle?.minFontSize, 10);
        return size > 0 ? size : 16;
    }

    /**
     * 自动缩放字幕字号：文本越长越往下压字号，保证不超出字幕容器（避免超屏）。
     * 以配置字号为上限，逐步减小，最小不低于配置的 minFontSize。
     */
    _autoFitSubtitle() {
        const el = this.subtitleText;
        const container = this.subtitleContainer;
        const base = this._subtitleBaseSize();
        el.style.fontSize = base + 'px';

        const minSize = this._subtitleMinSize();
        let size = base;
        // 容器受 max-height:34vh / max-width:72% 限制；scroll 尺寸超过 client 尺寸即溢出
        while (size > minSize) {
            if (container.scrollHeight <= container.clientHeight + 2 &&
                container.scrollWidth <= container.clientWidth + 2) {
                break;
            }
            size -= 2;
            el.style.fontSize = size + 'px';
        }

        // 超长文本兜底（参考 live-2d）：缩到最小字号仍溢出时，
        // 在固定高度内滚动到底部显示最新文本，避免上下被 overflow 裁切遮挡。
        if (container.scrollHeight > container.clientHeight + 2) {
            container.scrollTop = container.scrollHeight;
        } else {
            container.scrollTop = 0;
        }
    }

    // ============================================================
    // AI 流式响应 → 字幕 + 台词动画；结束 → TTS
    // ============================================================

    setupAIListeners() {
        // 流式 chunk：只累积文本不显示字幕——字幕等语音开始时一起出现
        window.overlayAPI.onAIResponseChunk((chunk) => {
            this.currentAIResponseText += chunk;
        });

        // 回复结束：暂存全文，等 TTS 音频真正开始播放（TTS_START）才显示字幕。
        // 不在此显示字幕：严格跟随音频，避免 LLM 出文本（TTS 还在合成）时提前弹出；
        // TTS 失败/跳过由 onAIError 走兜底显示路径。
        window.overlayAPI.onAIResponseEnd((data) => {
            const fullText = (data && data.fullText) || this.currentAIResponseText;
            this.pendingVoiceText = fullText || '';
            this.voiceActive = false;
        });

        // 语音真正开始播放：字幕与语音同步出现（优先中文翻译，否则日语原文）
        // 注意：变身 / 台词动画只由「用户说出台词」短路触发（main/ipc/ai.ipc.js），
        // 不在 AI 回复（TTS）里触发——LLM 说出对应台词时不触发变身和动画。
        window.overlayAPI.onTTSStart(() => {
            this.voiceActive = true;
            this.showVoiceSubtitle(0); // 保持显示直到 TTS_END
        });

        // 语音播放结束：字幕再停留几秒后自动消失
        window.overlayAPI.onTTSEnd(() => {
            if (!this.voiceActive) return;
            this.voiceActive = false;
            this.showVoiceSubtitle(4000);
        });

        // 日语 → 中文：语音播放期间（含结束后停留期）原地把字幕换成中文，不重置计时
        window.overlayAPI.onAITranslation((data) => {
            const translated = data && data.translated;
            if (!translated) return;
            this.latestTranslation = translated;
            if (this.voiceSubtitleShown) {
                const aiLabel = this.config?.ui?.subtitle_labels?.ai || 'AI';
                this.subtitleText.textContent = `${aiLabel}: ${translated}`;
                this._autoFitSubtitle();
            }
        });

        window.overlayAPI.onAIError((error) => {
            console.error('[Overlay] AI 错误:', JSON.stringify(error));
            // TTS 失败/跳过时把已生成的回复用字幕兜底显示（有回复就有字幕）
            if (this.pendingVoiceText && !this.voiceActive) {
                const text = this.pendingVoiceText;
                this.pendingVoiceText = '';
                this.showVoiceSubtitle(8000, text);
            } else {
                this.showSubtitle('⚠ ' + ((error && error.message) || 'AI 请求失败'), 4000);
            }
        });

        // 覆盖层字幕动画（台词动画 overlay-anim 类型短路触发，不走 LLM 也直接播放）
        window.overlayAPI.onOverlayAnim((data) => {
            if (!data) return;
            this.triggerOverlayAnim(data.effect, data.color, data.duration);
        });
    }

    /**
     * 显示随语音联动的 AI 回复字幕。
     * @param {number} duration 0=保持到 TTS_END；>0=停留毫秒数（语音结束后停留几秒再消失）
     * @param {string} [textOverride] 覆盖显示文本（兜底路径用）
     */
    showVoiceSubtitle(duration, textOverride) {
        const aiLabel = this.config?.ui?.subtitle_labels?.ai || 'AI';
        const body = textOverride !== undefined
            ? textOverride
            : (this.latestTranslation || this.pendingVoiceText || this.currentAIResponseText);
        if (!body) return;
        this.voiceSubtitleShown = true;
        this.showSubtitle(`${aiLabel}: ${body}`, duration);
        clearTimeout(this.voiceHideTimer);
        if (duration > 0) {
            this.voiceHideTimer = setTimeout(() => { this.voiceSubtitleShown = false; }, duration);
        }
    }

    /** 覆盖层字幕动画（flash / pulse，颜色走 --anim-color） */
    triggerOverlayAnim(effect, color, duration) {
        const el = this.subtitleContainer;
        el.classList.remove('overlay-flash', 'overlay-pulse');
        if (color) el.style.setProperty('--anim-color', color);
        void el.offsetWidth; // reflow 重启动画
        el.classList.add(effect === 'pulse' ? 'overlay-pulse' : 'overlay-flash');
        const dur = Math.max(300, duration || 500);
        setTimeout(() => {
            el.classList.remove('overlay-flash', 'overlay-pulse');
            el.style.removeProperty('--anim-color');
        }, dur + 100);
    }

    // ============================================================
    // 语音相关字幕（ASR 采集在壁纸窗口，这里只负责显示）
    // ============================================================

    setupVoiceListeners() {
        // 识别出的用户文本（主进程广播）
        window.overlayAPI.onUserMessage((data) => {
            const text = data && data.text;
            if (!text) return;
            const userLabel = this.config?.ui?.subtitle_labels?.user || '用户';
            this.showSubtitle(`${userLabel}: ${text}`, 3000);
            // 新一问开始：重置本条回复的流式状态 + 语音字幕联动状态
            this.currentAIResponseText = '';
            this.pendingVoiceText = '';
            this.latestTranslation = null;
            this.voiceActive = false;
            this.voiceSubtitleShown = false;
            clearTimeout(this.voiceHideTimer);
            // 注：用户「说出」变身/台词关键词的短路触发在 main/ipc/ai.ipc.js（跳过 LLM 直接触发），
            // 这里不再重复触发，避免一次语音触发两次变身。
        });

        // ASR 状态提示（麦克风异常 / 服务未启动 / 录音过短等）
        window.overlayAPI.onASRNotify((message) => {
            this.showSubtitle('⚠ ' + message, 4000);
        });

        // 录音状态（开始/结束）→ 顶部录音指示器
        window.overlayAPI.onRecordingState((recording) => this.setRecordingIndicator(recording));
    }

    /** 录音指示器：显示时本地计时，隐藏时清理 */
    setRecordingIndicator(recording) {
        if (!this.recordingIndicator) return;

        if (recording) {
            this.recordingIndicator.classList.add('visible');
            if (this.recordingTimeEl) this.recordingTimeEl.textContent = '0.0s';
            const startedAt = Date.now();
            clearInterval(this.recTimer);
            this.recTimer = setInterval(() => {
                if (this.recordingTimeEl) {
                    this.recordingTimeEl.textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + 's';
                }
            }, 100);
        } else {
            this.recordingIndicator.classList.remove('visible');
            clearInterval(this.recTimer);
            this.recTimer = null;
        }
    }

    // ============================================================
    // 配置更新
    // ============================================================

    setupConfigListener() {
        window.overlayAPI.onConfigUpdated((config) => {
            const prevFontPath = this.config?.ui?.subtitle?.fontPath;
            this.config = config;

            // 字号/开关/位置每次同步；字体路径变化时才重新加载
            const sub = config?.ui?.subtitle || {};
            const size = parseInt(sub.fontSize, 10);
            if (size > 0) this.subtitleText.style.fontSize = size + 'px';
            this.applySubtitlePosition(sub);
            if (sub.enabled === false) this.subtitleContainer.classList.remove('visible');
            if (sub.fontPath !== prevFontPath) this.applySubtitleStyle();
        });
    }

    // ============================================================
    // 工具
    // ============================================================
}

window.addEventListener('error', (e) => {
    console.error('[Overlay] 未捕获异常:', e.message, e.filename, e.lineno);
});
window.addEventListener('unhandledrejection', (e) => {
    console.error('[Overlay] 未处理的 Promise 拒绝:', e.reason?.message || e.reason);
});

const overlayApp = new OverlayApp();
