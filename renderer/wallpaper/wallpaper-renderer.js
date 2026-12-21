// wallpaper-renderer.js - 壁纸渲染器（三模式版）
// 模式：fullscreen（全屏 desktop 层） / windowed（无边框小窗，可拖动/边缘拉伸） / pet（终端，透明小窗可拖动）
// 交互：
//   全屏：Esc 由主进程 globalShortcut 切到配置的退出模式（小窗/终端）
//   小窗/终端：双击画面（或终端形象）恢复全屏；顶部控制条拖动窗口，✕ 关闭壁纸
// 其他：壁纸图片 + 音频能量亮度联动 + 滤镜 + 关键词特效

class WallpaperRenderer {
    constructor() {
        this.wallpaperImage = document.getElementById('wallpaper-image');
        this.wallpaperStage = document.getElementById('wallpaper-stage');
        this.petLayers = document.getElementById('pet-layers');
        this.petBaseImage = document.getElementById('pet-base-image');
        this.petLayerImage = document.getElementById('pet-layer-image');
        // 第二形态（终端变身形态）：图1 底图 + 图2 屏幕层
        this.petForm2BaseImage = document.getElementById('pet-form2-base-image');
        this.petForm2LayerImage = document.getElementById('pet-form2-layer-image');
        this.petPlaceholder = document.getElementById('pet-placeholder');
        this.effectOverlay = document.getElementById('effect-overlay');
        this.morphVideo = document.getElementById('morph-video');
        this.startupTransition = new WallpaperStartupTransition(
            document.getElementById('startup-transition'), document.getElementById('startup-audio')
        );

        // 显示模式：'fullscreen' | 'windowed' | 'pet'
        this.mode = 'fullscreen';

        // 壁纸配置（默认值，会被配置覆盖）
        this.idleBrightness = 1.0;
        this.activeBrightness = 1.5;
        this.brightnessSmooth = 0.1;
        this.blendMode = 'normal';
        this.opacity = 1.0;
        this.blur = 0;
        this.saturate = 1.0;
        this.hueRotate = 0;
        this.contrast = 1.0;
        this.petBaseImagePath = '';
        this.petLayerImagePath = '';
        // 第二形态图片路径（终端变身形态）
        this.petForm2BaseImagePath = '';
        this.petForm2LayerImagePath = '';
        // 终端形态：1=第一形态（常态），2=第二形态（变身形态）
        this.petForm = 1;
        this._petForm2Timer = null;
        this.PET_FORM2_HOLD_MS = 3 * 60 * 1000; // 变身请求后保持第二形态 3 分钟
        // 终端缩放比例（本地镜像，随主进程广播同步）
        this.petScale = 1.0;

        // 按模式独立的菜单设置（缩放 / 最大亮度 / 平滑）
        this.modeSettings = {
            fullscreen: { scale: 1.0, brightness: 1.5, smooth: 0.1 },
            windowed: { scale: 1.0, brightness: 1.5, smooth: 0.1 },
            pet: { scale: 1.0, brightness: 1.5, smooth: 0.1 }
        };

        // 亮度动态状态
        this.currentBrightness = 1.0;
        this.targetBrightness = 1.0;
        this.isTTSActive = false;
        this.lastTTSTime = 0;
        this.ttsTimeout = 2000;

        // TTS 播放链路（与 my-neuro 相同：<audio> → MediaElementSource → gain → analyser → destination）
        // 放在壁纸窗口播放的原因：壁纸窗口是常驻可见、可聚焦的普通窗口，
        // 而覆盖层 focusable:false + 鼠标穿透，可能因无用户激活导致音频上下文挂起。
        this.ttsContext = null;
        this.ttsAnalyser = null;
        this.ttsDataArray = null;
        this.currentAudio = null;
        this.currentAudioUrl = null;
        this._energyRaf = null;
        this.ttsPlaying = false;   // TTS 音频是否正在播放（变身音效结束时判断是否恢复亮度）

        // 变身状态（RGB 变色 + 视效 + 变身动画视频 + 音效，三模式通用）
        this.morphColor = null;        // 当前变身的 RGB 颜色（null=恢复原色）
        this.morphColorFlow = false;   // RGB 彩色变幻：循环流动所有颜色（优先于固定色）
        this._morphVisualTimer = null; // 变色/动画恢复定时器
        this._morphAudio = null;       // 变身音效音频实例
        this._morphAudioUrl = null;    // 变身音效 blob URL
        this._morphPendingRestore = 0; // 待结束的变身资源数（音效/视频都结束后恢复原色）

        // 配置（壁纸图片 / 滤镜 / 终端图）
        this.config = null;

        this.init();
    }

    init() {
        this.setupModeControls();
        this.setupMenu();

        // 主动拉取配置（壁纸图片 / 终端图 / 滤镜）
        this.initialConfig = Promise.resolve();
        if (window.wallpaperAPI.getConfig) {
            this.initialConfig = window.wallpaperAPI.getConfig()
                .then(result => {
                    if (result && result.success && result.config) {
                        this.config = result.config;
                        this.applyConfig(result.config.wallpaper || {});
                    }
                })
                .catch(e => console.warn('[Wallpaper] 拉取配置失败:', e));
        }

        window.wallpaperAPI.onAudioData((data) => {
            if (data.energy !== undefined) this.onAudioEnergy(data.energy);
        });

        this.setupTTSPlayback();

        window.wallpaperAPI.onEffect((data) => {
            this.playEffect(data.effect, data.color, data.duration);
        });

        window.wallpaperAPI.onMorph((data) => {
            this.playMorph(data);
        });

        window.wallpaperAPI.onStartupTransition((command, id) => this.handleStartupTransition(command, id));

        window.wallpaperAPI.onConfig((config) => this.applyConfig(config));

        window.wallpaperAPI.onImageChange((imagePath) => this.loadWallpaper(imagePath));

        window.wallpaperAPI.onConfigUpdated((config) => {
            this.config = config;
            if (config.wallpaper) this.applyConfig(config.wallpaper);
        });

        this.animationLoop();
        console.log('[Wallpaper] 壁纸渲染器已启动（三模式）');
    }

    async handleStartupTransition(command, id) {
        if (command === 'prepare') {
            this.hideFullscreenHint();
            this.hideMenu();
            // 先解码实际壁纸，再绘制开场首帧，避免窗口打开时闪出桌面。
            let timeout;
            const wallpaperReady = Promise.race([
                this.initialConfig.then(() => this.wallpaperImage.decode()).catch(() => {}),
                new Promise(resolve => { timeout = setTimeout(resolve, 4200); })
            ]);
            try {
                await wallpaperReady;
                this.startupTransition.prepare(this.wallpaperImage);
            } catch (error) {
                this.startupTransition.reset();
                console.warn('[Wallpaper] 无法准备开机动画:', error);
            } finally {
                clearTimeout(timeout);
            }
            this.currentBrightness = this.targetBrightness;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            window.wallpaperAPI.reportStartupProgress('prepared', id);
        } else if (command === 'play') {
            try {
                await this.startupTransition.play();
            } catch (error) {
                console.warn('[Wallpaper] 无法播放开机动画:', error);
            }
            this.showFullscreenHint();
            window.wallpaperAPI.reportStartupProgress('finished', id);
        }
    }

    // ============================================================
    // 模式控制
    // ============================================================

    setupModeControls() {
        // 双击：小窗/终端 → 回全屏；全屏无动作（聊天由全局 Q 键弹出）
        document.addEventListener('dblclick', (e) => {
            if (this.mode === 'windowed' || this.mode === 'pet') {
                window.wallpaperAPI.setMode('fullscreen');
            }
        });

        // 小窗：自定义拖拽移动窗口（renderer pointerdown → 主进程 handleWallpaperDrag）。
        // 位移由主进程用 screen.getCursorScreenPoint 计算（DIP，与 getPosition/setPosition 同坐标系），
        // 规避高 DPI 下 screenX 单位不一致；同时保留右键菜单与双击全屏。
        this.wallpaperStage.addEventListener('pointerdown', (e) => {
            if (this.mode !== 'windowed' || e.button !== 0) return;
            e.preventDefault();
            window.wallpaperAPI.dragWindow('start');
            const onMove = () => window.wallpaperAPI.dragWindow('move');
            const onUp = () => {
                this.wallpaperStage.removeEventListener('pointermove', onMove);
                this.wallpaperStage.removeEventListener('pointerup', onUp);
                this.wallpaperStage.removeEventListener('pointercancel', onUp);
                window.wallpaperAPI.dragWindow('end');
            };
            try { this.wallpaperStage.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
            this.wallpaperStage.addEventListener('pointermove', onMove);
            this.wallpaperStage.addEventListener('pointerup', onUp);
            this.wallpaperStage.addEventListener('pointercancel', onUp);
        });

        const petStage = document.getElementById('pet-stage');

        // 终端：拖动形象 = 在窗口内移动 DOM（position:fixed 的 #pet-stage），照抄 dsh-pet：
        // setPointerCapture + 按下点相对形象中心偏移 offX/offY + clientX/clientY 绝对定位 + 拖拽阈值。
        // 只改 #pet-stage 的 left/top，不移动窗口，从根上消除「移动窗口导致形象偏移/放大」。
        if (petStage) {
            let press = null;
            petStage.addEventListener('pointerdown', (e) => {
                if (this.mode !== 'pet' || e.button !== 0) return;
                // 点击菜单图标时不进入拖拽（否则 setPointerCapture 会吞掉图标的 click 事件，导致菜单点不开）
                if (e.target && e.target.closest && e.target.closest('#pet-menu-trigger')) return;
                e.preventDefault();
                const r = petStage.getBoundingClientRect();
                press = {
                    sx: e.clientX,
                    sy: e.clientY,
                    offX: e.clientX - (r.left + r.width / 2),
                    offY: e.clientY - (r.top + r.height / 2),
                    halfW: r.width / 2,
                    halfH: r.height / 2,
                    dragging: false
                };
                try { petStage.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
            });
            petStage.addEventListener('pointermove', (e) => {
                if (!press || this.mode !== 'pet') return;
                const dx = e.clientX - press.sx;
                const dy = e.clientY - press.sy;
                if (!press.dragging) {
                    if (Math.hypot(dx, dy) < 3) return; // 拖拽阈值，避免轻点被当作拖动
                    press.dragging = true;
                }
                petStage.style.left = (e.clientX - press.offX - press.halfW) + 'px';
                petStage.style.top = (e.clientY - press.offY - press.halfH) + 'px';
            });
            const endPetDrag = () => { press = null; };
            petStage.addEventListener('pointerup', endPetDrag);
            petStage.addEventListener('pointercancel', endPetDrag);

            // 悬停形象：显示右上角菜单图标；移出隐藏
            petStage.addEventListener('mouseenter', () => {
                if (this.mode === 'pet') this.showMenuTrigger();
            });
            petStage.addEventListener('mouseleave', () => {
                this.hideMenuTrigger();
            });
        }

        // 全屏 / 小窗：右键弹出共用菜单（终端改用右上角菜单图标，见上方）
        document.addEventListener('contextmenu', (e) => {
            if (this.mode === 'pet') return;
            e.preventDefault();
            if (this.startupTransition.active) return;
            this.showMenu(e.clientX, e.clientY);
        });

        // 终端动态穿透：鼠标在形象/菜单/图标区域时关闭穿透，否则开启穿透（透明区域点击直达桌面）
        document.addEventListener('mousemove', (e) => {
            if (this.mode !== 'pet') return;
            const target = e.target;
            const interactive = target && target.closest
                ? !!target.closest('#pet-stage, #pet-menu, #pet-menu-trigger')
                : false;
            if (interactive !== this._petInteractive) {
                this._petInteractive = interactive;
                window.wallpaperAPI.setPetInteractive(interactive);
            }
        });

        // 主进程模式广播（Esc / 双击 / 托盘都会走这里）
        window.wallpaperAPI.onModeChanged((mode) => {
            this.mode = mode;
            document.body.classList.remove('fullscreen', 'windowed', 'pet');
            document.body.classList.add(mode);

            if (mode === 'fullscreen') {
                this.showFullscreenHint();
            } else {
                this.hideFullscreenHint();
            }
            this.hideMenuTrigger();
            if (mode === 'pet') this.initPetStage();
            this.applyModeSettings(mode);
            this.updateMenuActiveMode();
            console.log('[Wallpaper] 模式切换:', mode);
        });

        this.showFullscreenHint();
    }

    /** 进入全屏时显示一次性操作提示，10 秒后淡出 */
    showFullscreenHint() {
        const hint = document.getElementById('fullscreen-hint');
        if (!hint) return;
        hint.classList.remove('hint-hidden');
        clearTimeout(this._hintTimer);
        this._hintTimer = setTimeout(() => hint.classList.add('hint-hidden'), 10000);
    }

    hideFullscreenHint() {
        const hint = document.getElementById('fullscreen-hint');
        if (hint) hint.classList.add('hint-hidden');
        clearTimeout(this._hintTimer);
    }

    /** 进入终端模式时初始化形象位置与尺寸（首次定位右下角，之后保持用户拖拽的位置） */
    initPetStage() {
        const stage = document.getElementById('pet-stage');
        if (!stage) return;
        this.applyPetScale(this.petScale);
        if (!this._petInited) {
            this._petInited = true;
            const w = stage.offsetWidth || 260;
            const h = stage.offsetHeight || 300;
            stage.style.left = Math.max(0, window.innerWidth - w - 60) + 'px';
            stage.style.top = Math.max(0, window.innerHeight - h - 20) + 'px';
        }
    }

    /** 在 DOM 层缩放终端形象（改 #pet-stage 尺寸，照抄 dsh-pet 不 resize 窗口） */
    applyPetScale(scale) {
        const stage = document.getElementById('pet-stage');
        if (!stage) return;
        const s = Number(scale) || 1;
        stage.style.width = Math.round(260 * s) + 'px';
        stage.style.height = Math.round(300 * s) + 'px';
    }

    /** 应用当前模式的三项独立设置（缩放 / 最大亮度 / 平滑） */
    applyModeSettings(mode) {
        const s = this.modeSettings[mode] || this.modeSettings.fullscreen;
        if (s.brightness !== undefined) this.activeBrightness = s.brightness;
        if (s.smooth !== undefined) this.brightnessSmooth = s.smooth;
        this.applyScale(s.scale !== undefined ? s.scale : 1);
        this.syncMenuFromConfig();
    }

    /** 按模式应用缩放：终端=形象尺寸，全屏/小窗=画面缩放（zoom） */
    applyScale(scale) {
        const s = Number(scale) || 1;
        if (this.mode === 'pet') {
            this.applyPetScale(s);
        } else {
            this.wallpaperImage.style.transform = s === 1 ? '' : `scale(${s})`;
        }
    }

    // ============================================================
    // 三模式共用悬浮菜单
    // ============================================================

    setupMenu() {
        this.petMenu = document.getElementById('pet-menu');
        this.menuTrigger = document.getElementById('pet-menu-trigger');
        this.menuScale = document.getElementById('menu-scale');
        this.menuScaleVal = document.getElementById('menu-scale-val');
        this.menuBrightness = document.getElementById('menu-brightness');
        this.menuBrightnessVal = document.getElementById('menu-brightness-val');
        this.menuSmooth = document.getElementById('menu-smooth');
        this.menuSmoothVal = document.getElementById('menu-smooth-val');
        this.menuModeButtons = Array.from(document.querySelectorAll('.menu-mode'));
        if (!this.petMenu) return;

        // 模式切换
        this.menuModeButtons.forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                window.wallpaperAPI.setMode(btn.dataset.mode);
                this.hideMenu();
            });
        });

        // 防抖持久化（三项设置修改后统一保存）
        const scheduleSave = () => {
            clearTimeout(this._menuSaveTimer);
            this._menuSaveTimer = setTimeout(() => this.saveMenuConfig(), 250);
        };

        // 缩放：按模式生效（终端=形象尺寸走主进程广播，全屏/小窗=画面缩放）
        this.menuScale.addEventListener('input', (e) => {
            const scale = parseFloat(e.target.value);
            this.menuScaleVal.textContent = scale.toFixed(2);
            this.modeSettings[this.mode].scale = scale;
            this.applyScale(scale);
            if (this.mode === 'pet') {
                this.petScale = scale;
                window.wallpaperAPI.setPetScale(scale);
            }
            scheduleSave();
        });

        // 亮度 / 平滑：按模式保存 + 即时生效
        this.menuBrightness.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.menuBrightnessVal.textContent = v.toFixed(2);
            this.activeBrightness = v;
            this.modeSettings[this.mode].brightness = v;
            scheduleSave();
        });
        this.menuSmooth.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.menuSmoothVal.textContent = v.toFixed(2);
            this.brightnessSmooth = v;
            this.modeSettings[this.mode].smooth = v;
            scheduleSave();
        });

        // 退出壁纸
        const exitBtn = document.getElementById('menu-exit');
        if (exitBtn) {
            exitBtn.addEventListener('click', () => {
                window.wallpaperAPI.stopWallpaper();
                this.hideMenu();
            });
        }

        // 终端菜单图标：点击弹出共用菜单（菜单出现在图标左下方）
        if (this.menuTrigger) {
            this.menuTrigger.addEventListener('click', (e) => {
                e.stopPropagation();
                const r = this.menuTrigger.getBoundingClientRect();
                this.hideMenuTrigger();
                this.showMenu(r.right, r.bottom + 6);
            });
        }

        // 主进程缩放比例广播：同步菜单滑条 + DOM 层缩放
        window.wallpaperAPI.onPetScale((scale) => {
            this.petScale = scale;
            this.modeSettings.pet.scale = scale;
            if (this.mode === 'pet') {
                if (this.menuScale) {
                    this.menuScale.value = scale;
                    this.menuScaleVal.textContent = scale.toFixed(2);
                }
                this.applyPetScale(scale);
            }
        });

        // 小窗右键：主进程拦截 Windows 系统菜单后，通过此事件通知渲染层弹共用菜单
        window.wallpaperAPI.onShowMenu((pos) => {
            if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
                this.showMenu(pos.x, pos.y);
            }
        });

        // 菜单自身：悬停时取消自动隐藏，离开后再隐藏（配合终端 hover 无闪断）
        this.petMenu.addEventListener('mouseenter', () => clearTimeout(this._menuHideTimer));
        this.petMenu.addEventListener('mouseleave', () => this.hideMenu());

        // 点击菜单外部 / 按 Esc 关闭
        document.addEventListener('click', (e) => {
            if (this.petMenu && !this.petMenu.contains(e.target)) this.hideMenu();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') this.hideMenu();
        });

        this.syncMenuFromConfig();
    }

    saveMenuConfig() {
        if (!this.config || !this.config.wallpaper) return;
        // 兼容：全局字段仍保存当前模式的值（旧逻辑依赖）
        this.config.wallpaper.ttsActiveBrightness = this.activeBrightness;
        this.config.wallpaper.brightnessSmooth = this.brightnessSmooth;
        // 按模式独立设置
        this.config.wallpaper.modeSettings = this.modeSettings;
        if (window.wallpaperAPI.saveConfig) {
            window.wallpaperAPI.saveConfig(this.config)
                .catch((err) => console.warn('[Wallpaper] 保存配置失败:', err));
        }
    }

    syncMenuFromConfig() {
        if (!this.menuBrightness || !this.menuSmooth) return;
        const s = this.modeSettings[this.mode] || this.modeSettings.fullscreen;
        const scale = s.scale !== undefined ? s.scale : 1;
        if (this.menuScale) {
            this.menuScale.value = scale;
            this.menuScaleVal.textContent = scale.toFixed(2);
        }
        this.menuBrightness.value = this.activeBrightness;
        this.menuBrightnessVal.textContent = this.activeBrightness.toFixed(2);
        this.menuSmooth.value = this.brightnessSmooth;
        this.menuSmoothVal.textContent = this.brightnessSmooth.toFixed(2);
    }

    showMenu(x, y) {
        if (!this.petMenu) return;
        this.petMenu.classList.remove('hidden');
        // 先显示再取真实尺寸，做防溢出钳制（终端小窗也能完整显示）
        const rect = this.petMenu.getBoundingClientRect();
        const margin = 8;
        let left = x;
        let top = y;
        if (left + rect.width > window.innerWidth - margin) left = window.innerWidth - rect.width - margin;
        if (top + rect.height > window.innerHeight - margin) top = window.innerHeight - rect.height - margin;
        if (left < margin) left = margin;
        if (top < margin) top = margin;
        this.petMenu.style.left = left + 'px';
        this.petMenu.style.top = top + 'px';
        this.updateMenuActiveMode();
    }

    hideMenu() {
        if (this.petMenu) this.petMenu.classList.add('hidden');
    }

    /** 显示终端菜单图标（悬停形象时） */
    showMenuTrigger() {
        if (this.menuTrigger) this.menuTrigger.classList.remove('hidden');
    }

    /** 隐藏终端菜单图标 */
    hideMenuTrigger() {
        if (this.menuTrigger) this.menuTrigger.classList.add('hidden');
    }

    updateMenuActiveMode() {
        if (!this.menuModeButtons) return;
        this.menuModeButtons.forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.mode === this.mode);
        });
    }

    // ============================================================
    // 图片加载（本地绝对路径 → file:/// URL）
    // ============================================================

    toFileUrl(p) {
        if (!p) return '';
        if (/^(https?:|data:|file:)/i.test(p)) return p;
        const normalized = p.replace(/\\/g, '/');
        const encodePath = value => value.split('/').map(encodeURIComponent).join('/');
        if (normalized.startsWith('//')) return 'file:' + encodePath(normalized);
        if (/^[a-z]:\//i.test(normalized)) return 'file:///' + normalized.slice(0, 2) + encodePath(normalized.slice(2));
        return 'file://' + encodePath(normalized);
    }

    loadWallpaper(imagePath) {
        if (!imagePath) {
            this.wallpaperImage.removeAttribute('src');
            return;
        }
        const url = this.toFileUrl(imagePath);
        if (this.wallpaperImage.getAttribute('src') !== url) this.wallpaperImage.src = url;
        this.wallpaperImage.onload = () => console.log('[Wallpaper] 壁纸已加载:', imagePath);
        this.wallpaperImage.onerror = () => {
            console.warn('[Wallpaper] 壁纸加载失败，使用默认渐变背景:', imagePath);
            this.wallpaperImage.removeAttribute('src');
        };
    }

    loadPetBaseImage(imagePath) {
        if (imagePath) {
            this.petBaseImage.src = this.toFileUrl(imagePath);
            this.petBaseImage.onerror = () => {
                console.warn('[Wallpaper] 终端底层图加载失败:', imagePath);
                this.petBaseImage.removeAttribute('src');
                this.updatePetLayers();
            };
        } else {
            this.petBaseImage.removeAttribute('src');
        }
        this.updatePetLayers();
    }

    loadPetLayerImage(imagePath) {
        if (imagePath) {
            this.petLayerImage.src = this.toFileUrl(imagePath);
            this.petLayerImage.onerror = () => {
                console.warn('[Wallpaper] 终端上层图加载失败:', imagePath);
                this.petLayerImage.removeAttribute('src');
                this.updatePetLayers();
            };
        } else {
            this.petLayerImage.removeAttribute('src');
        }
        this.updatePetLayers();
    }

    /** 第二形态图1（底图）：加载失败时回退第一形态，避免终端形象消失 */
    loadPetForm2BaseImage(imagePath) {
        if (imagePath) {
            this.petForm2BaseImage.src = this.toFileUrl(imagePath);
            this.petForm2BaseImage.onerror = () => {
                console.warn('[Wallpaper] 终端第二形态底层图加载失败:', imagePath);
                this.petForm2BaseImage.removeAttribute('src');
                if (this.petForm === 2) this.restorePetForm1();
                this.updatePetLayers();
            };
        } else {
            this.petForm2BaseImage.removeAttribute('src');
        }
        this.updatePetLayers();
    }

    /** 第二形态图2（上层屏幕层）：加载失败同样回退第一形态 */
    loadPetForm2LayerImage(imagePath) {
        if (imagePath) {
            this.petForm2LayerImage.src = this.toFileUrl(imagePath);
            this.petForm2LayerImage.onerror = () => {
                console.warn('[Wallpaper] 终端第二形态上层图加载失败:', imagePath);
                this.petForm2LayerImage.removeAttribute('src');
                if (this.petForm === 2) this.restorePetForm1();
                this.updatePetLayers();
            };
        } else {
            this.petForm2LayerImage.removeAttribute('src');
        }
        this.updatePetLayers();
    }

    /** 任一层存在即显示双层形象，否则显示占位；按当前形态切换第一/第二形态显隐 */
    updatePetLayers() {
        const hasAny = !!(this.petBaseImagePath || this.petLayerImagePath ||
            this.petForm2BaseImagePath || this.petForm2LayerImagePath);
        if (!hasAny) {
            this.showPetPlaceholder();
            return;
        }
        this.petPlaceholder.style.display = 'none';
        // 第二形态路径缺失时保持第一形态，避免切换后形象消失
        const useForm2 = this.petForm === 2 &&
            !!(this.petForm2BaseImagePath || this.petForm2LayerImagePath);
        this.petBaseImage.style.display = this.petBaseImagePath ? '' : 'none';
        this.petLayerImage.style.display = this.petLayerImagePath ? '' : 'none';
        this.petForm2BaseImage.style.display = this.petForm2BaseImagePath ? '' : 'none';
        this.petForm2LayerImage.style.display = this.petForm2LayerImagePath ? '' : 'none';
        // class 控制淡入淡出（见 wallpaper.css 的 #pet-layers.form2 规则）
        this.petLayers.classList.toggle('form2', useForm2);
    }

    // ============================================================
    // 终端第二形态（变身形态）
    //
    // 终端模式下任意变身触发即切换到第二形态：图1 底图 + 图2 屏幕层。
    // 图2 继续绑定音频亮度 / RGB 染色 / 视效；拖拽、缩放、交互完全复用第一形态。
    // 连续 3 分钟没有新的变身请求（每次触发都会重置计时）后自动恢复第一形态。
    // ============================================================

    /** 进入第二形态（终端模式变身触发时调用），并重置 3 分钟保持计时 */
    enterPetForm2() {
        if (this.mode !== 'pet') return; // 仅终端模式生效
        if (!this.petForm2BaseImagePath && !this.petForm2LayerImagePath) return; // 未配置保持第一形态
        // 第二形态图片加载失败时（src 已被 onerror 移除）保持第一形态，避免切换后形象消失
        const form2Ready = !!(this.petForm2BaseImage.getAttribute('src') ||
            this.petForm2LayerImage.getAttribute('src'));
        if (!form2Ready) return;
        if (this.petForm !== 2) {
            this.petForm = 2;
            this.updatePetLayers();
            console.log('[Wallpaper] 终端切换第二形态（变身触发）');
        }
        clearTimeout(this._petForm2Timer);
        this._petForm2Timer = setTimeout(() => this.restorePetForm1(), this.PET_FORM2_HOLD_MS);
    }

    /** 恢复第一形态（3 分钟无变身请求 / 第二形态资源加载失败） */
    restorePetForm1() {
        clearTimeout(this._petForm2Timer);
        this._petForm2Timer = null;
        if (this.petForm !== 1) {
            this.petForm = 1;
            this.updatePetLayers();
            console.log('[Wallpaper] 终端恢复第一形态（3 分钟无变身请求）');
        }
    }

    showPetPlaceholder() {
        this.petBaseImage.removeAttribute('src');
        this.petLayerImage.removeAttribute('src');
        this.petForm2BaseImage.removeAttribute('src');
        this.petForm2LayerImage.removeAttribute('src');
        this.petBaseImage.style.display = 'none';
        this.petLayerImage.style.display = 'none';
        this.petForm2BaseImage.style.display = 'none';
        this.petForm2LayerImage.style.display = 'none';
        this.petLayers.classList.remove('form2');
        this.petPlaceholder.style.display = '';
    }

    // ============================================================
    // TTS 播放（在此窗口播放）+ 能量 → 亮度
    // ============================================================

    setupTTSPlayback() {
        window.wallpaperAPI.onTTSAudio((data) => {
            if (data && data.audioBase64) this.playTTS(data.audioBase64);
        });
        window.wallpaperAPI.onTTSEnd(() => this.stopEnergyTracking());
    }

    /** 创建音频上下文并确保 running（最多等 800ms，避免无手势时永久挂起） */
    async ensureAudioContext() {
        if (!this.ttsContext) {
            this.ttsContext = new (window.AudioContext || window.webkitAudioContext)();
            this.ttsAnalyser = this.ttsContext.createAnalyser();
            this.ttsAnalyser.fftSize = 256;
            this.ttsDataArray = new Uint8Array(this.ttsAnalyser.frequencyBinCount);
            this.ttsAnalyser.connect(this.ttsContext.destination);
            console.log('[Wallpaper] TTS 音频上下文已创建, state:', this.ttsContext.state);
        }
        if (this.ttsContext.state !== 'running') {
            try {
                await Promise.race([
                    this.ttsContext.resume(),
                    new Promise((resolve) => setTimeout(resolve, 800))
                ]);
            } catch (e) { /* 忽略 */ }
        }
        return this.ttsContext.state === 'running';
    }

    toBlobUrl(base64, mime = 'audio/wav') {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: mime }));
    }

    /** 按音频头猜 MIME，避免把云端返回的 MP3 当成 WAV 播放 */
    guessAudioMime(base64) {
        try {
            const bin = atob(base64.slice(0, 16));
            const b = [];
            for (let i = 0; i < bin.length; i++) b.push(bin.charCodeAt(i));
            // ID3 或 MP3 frame sync
            if (b.length >= 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg';
            if (b.length >= 2 && b[0] === 0xFF && (b[1] & 0xE0) === 0xE0) return 'audio/mpeg';
            // RIFF/WAVE
            if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'audio/wav';
            // OggS
            if (b.length >= 4 && b[0] === 0x4F && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg';
        } catch (e) { /* 忽略 */ }
        return 'audio/wav';
    }

    stopCurrentTTS() {
        this.ttsPlaying = false;
        if (this.currentAudio) {
            try { this.currentAudio.onended = null; } catch (e) { /* 忽略 */ }
            try { this.currentAudio.onerror = null; } catch (e) { /* 忽略 */ }
            try { this.currentAudio.pause(); } catch (e) { /* 忽略 */ }
            this.currentAudio = null;
        }
        if (this.currentAudioUrl) {
            URL.revokeObjectURL(this.currentAudioUrl);
            this.currentAudioUrl = null;
        }
        this.cancelEnergyRaf();
    }

    async playTTS(base64) {
        this.stopCurrentTTS();

        try {
            this.currentAudioUrl = this.toBlobUrl(base64, this.guessAudioMime(base64));
            const audio = new Audio(this.currentAudioUrl);
            this.currentAudio = audio;
            console.log('[Wallpaper] 收到 TTS 音频, base64 长度:', base64.length);

            const ctxReady = await this.ensureAudioContext();

            if (ctxReady) {
                try {
                    const gain = this.ttsContext.createGain();
                    gain.gain.value = 1.0;
                    const source = this.ttsContext.createMediaElementSource(audio);
                    source.connect(gain);
                    gain.connect(this.ttsAnalyser);
                } catch (e) {
                    console.warn('[Wallpaper] MediaElementSource 创建失败，直接输出:', e.message);
                }
            } else {
                console.warn('[Wallpaper] AudioContext 不可用，直接播放（无能量联动）');
            }

            audio.onended = () => {
                this.ttsPlaying = false;
                this.stopEnergyTracking();
                this.notifyPlaybackDone();
            };
            audio.onerror = (e) => {
                console.error('[Wallpaper] TTS 音频元素错误:', e);
                this.ttsPlaying = false;
                this.stopEnergyTracking();
                this.notifyPlaybackDone();
            };

            await audio.play();
            this.ttsPlaying = true;
            if (ctxReady) this.startEnergyTracking();
            // 通知主进程 → 覆盖层：字幕从这一刻起与语音同步显示
            this.notifyPlaybackStarted();
            console.log('[Wallpaper] TTS 播放开始, 时长:', audio.duration);
        } catch (e) {
            console.error('[Wallpaper] TTS 播放失败:', e);
            this.stopEnergyTracking();
            this.notifyPlaybackDone();
        }
    }

    notifyPlaybackDone() {
        try { window.wallpaperAPI.notifyTTSPlaybackDone(); } catch (e) { /* 忽略 */ }
    }

    notifyPlaybackStarted() {
        try { window.wallpaperAPI.notifyTTSPlaybackStarted(); } catch (e) { /* 忽略 */ }
    }

    startEnergyTracking() {
        this.cancelEnergyRaf();
        const track = () => {
            if (!this.ttsAnalyser) return;
            this.ttsAnalyser.getByteFrequencyData(this.ttsDataArray);
            let sum = 0;
            for (let i = 0; i < this.ttsDataArray.length; i++) sum += this.ttsDataArray[i];
            const energy = Math.min(1, (sum / this.ttsDataArray.length) / 128);
            this.onAudioEnergy(energy);
            this._energyRaf = requestAnimationFrame(track);
        };
        track();
    }

    cancelEnergyRaf() {
        if (this._energyRaf) {
            cancelAnimationFrame(this._energyRaf);
            this._energyRaf = null;
        }
    }

    stopEnergyTracking() {
        this.cancelEnergyRaf();
        this.isTTSActive = false;
        this.targetBrightness = this.idleBrightness;
    }

    // ============================================================
    // TTS 音频能量 → 亮度
    // ============================================================

    onAudioEnergy(energy) {
        this.isTTSActive = true;
        this.lastTTSTime = Date.now();
        this.targetBrightness = this.idleBrightness +
            (this.activeBrightness - this.idleBrightness) * Math.min(1, energy);
    }

    animationLoop() {
        if (this.isTTSActive && Date.now() - this.lastTTSTime > this.ttsTimeout) {
            this.isTTSActive = false;
            this.targetBrightness = this.idleBrightness;
        }

        const diff = this.targetBrightness - this.currentBrightness;
        if (Math.abs(diff) > 0.001) {
            this.currentBrightness += diff * this.brightnessSmooth;
        } else {
            this.currentBrightness = this.targetBrightness;
        }

        // 滤镜链顺序：用户静态滤镜 → 变身染色（色相）→ 音频亮度（放最后）。
        // 音频亮度放最后是关键：brightness 是纯标量缩放，只做亮度呼吸、不改变色相，
        // 若放在染色(sepia)之前，音频能量抬高亮度会让 sepia 通道溢出、高光区变白，
        // 从而「音频响应把染色冲掉」——这正是持续变身与音频响应的冲突点。
        const brightness = `brightness(${this.currentBrightness.toFixed(3)})`;
        // 变身染色：优先「彩色变幻（彩虹循环）」，否则固定 RGB 色
        let tint = '';
        if (this.morphColorFlow) {
            // 色相随时间线性循环，覆盖整个色环；sepia 打底 + 拉满饱和度保证纯色渐变
            const hue = (performance.now() % RAINBOW_CYCLE_MS) / RAINBOW_CYCLE_MS * 360;
            tint = `sepia(1) saturate(4) hue-rotate(${Math.round(hue - 42)}deg)`;
        } else if (this.morphColor) {
            tint = tintFilter(this.morphColor);
        }
        const parts = [];
        if (this.blur > 0) parts.push(`blur(${this.blur.toFixed(1)}px)`);
        if (this.saturate !== 1.0) parts.push(`saturate(${this.saturate.toFixed(2)})`);
        if (this.hueRotate !== 0) parts.push(`hue-rotate(${this.hueRotate}deg)`);
        if (this.contrast !== 1.0) parts.push(`contrast(${this.contrast.toFixed(2)})`);
        if (tint) parts.push(tint);
        parts.push(brightness);
        this.wallpaperImage.style.filter = parts.join(' ');
        this.wallpaperImage.style.opacity = this.opacity.toFixed(2);
        this.wallpaperImage.style.mixBlendMode = this.blendMode;

        // 终端图2（上层屏幕角色）：变身染色 + 音频亮度（亮度在染色后，色相保持）
        // 第一 / 第二形态共用同一套音频亮度与 RGB 染色（第二形态图2 同步）
        this.petLayerImage.style.filter = tint ? `${tint} ${brightness}` : brightness;
        this.petForm2LayerImage.style.filter = tint ? `${tint} ${brightness}` : brightness;

        requestAnimationFrame(() => this.animationLoop());
    }

    // ============================================================
    // 配置应用
    // ============================================================

    applyConfig(config) {
        if (!config) return;

        if (config.imagePath !== undefined) this.loadWallpaper(config.imagePath);
        if (config.petBaseImagePath !== undefined) {
            this.petBaseImagePath = config.petBaseImagePath;
            this.loadPetBaseImage(config.petBaseImagePath);
        }
        if (config.petLayerImagePath !== undefined) {
            this.petLayerImagePath = config.petLayerImagePath;
            this.loadPetLayerImage(config.petLayerImagePath);
        }
        // 第二形态（终端变身形态）图层
        if (config.petForm2BaseImagePath !== undefined) {
            this.petForm2BaseImagePath = config.petForm2BaseImagePath;
            this.loadPetForm2BaseImage(config.petForm2BaseImagePath);
        }
        if (config.petForm2LayerImagePath !== undefined) {
            this.petForm2LayerImagePath = config.petForm2LayerImagePath;
            this.loadPetForm2LayerImage(config.petForm2LayerImagePath);
        }
        if (config.idleBrightness !== undefined) {
            this.idleBrightness = config.idleBrightness;
            if (!this.isTTSActive) this.targetBrightness = this.idleBrightness;
        }
        if (config.ttsActiveBrightness !== undefined) this.activeBrightness = config.ttsActiveBrightness;
        if (config.brightnessSmooth !== undefined) this.brightnessSmooth = config.brightnessSmooth;
        if (config.blendMode !== undefined) this.blendMode = config.blendMode;
        if (config.opacity !== undefined) this.opacity = config.opacity;
        if (config.blur !== undefined) this.blur = config.blur;
        if (config.saturate !== undefined) this.saturate = config.saturate;
        if (config.hueRotate !== undefined) this.hueRotate = config.hueRotate;
        if (config.contrast !== undefined) this.contrast = config.contrast;

        // 按模式独立设置：优先加载 modeSettings，旧配置则用全局亮度/平滑回填三模式默认
        if (config.modeSettings) {
            for (const m of ['fullscreen', 'windowed', 'pet']) {
                const src = config.modeSettings[m];
                if (src) {
                    if (src.scale !== undefined) this.modeSettings[m].scale = src.scale;
                    if (src.brightness !== undefined) this.modeSettings[m].brightness = src.brightness;
                    if (src.smooth !== undefined) this.modeSettings[m].smooth = src.smooth;
                }
            }
        } else {
            for (const m of ['fullscreen', 'windowed', 'pet']) {
                this.modeSettings[m].brightness = this.activeBrightness;
                this.modeSettings[m].smooth = this.brightnessSmooth;
            }
        }

        this.applyModeSettings(this.mode);
    }

    // ============================================================
    // 变身（三模式通用：fullscreen / windowed / pet）
    //
    // 触发链路：用户说出台词 → 主进程短路 → 读取音效二进制 + 视频路径 → 壁纸窗口。
    // 流程：① 播放对应音效（音频响应：能量 → 亮度，与 TTS 亮度响应一致）
    //       ② RGB 染色（fullscreen/windowed 作用于壁纸画面，pet 作用于最上层角色，结束后恢复原色）
    //       ③ 视效（flash/shake/glow/pulse，作用于最上层元素，见 playMorphAnimation）
    //       ④ 变身动画视频（变亮混合模式叠加，见 #morph-video 与 playMorphVideo；仅全屏模式播放）
    //
    // 作用目标按 this.mode：
    //   - fullscreen / windowed：壁纸画面 this.wallpaperImage
    //   - pet：终端最上层 this.petLayerImage（图2 屏幕角色）
    // ============================================================

    /** 变身入口：音效 + RGB 染色 + 视效 + 变身动画（视频） */
    playMorph(data) {
        const morph = data && data.morph;
        if (!morph || morph.enabled === false) return;

        const target = this.getMorphTarget();
        // 终端模式：任意变身触发即展开第二形态，并重置 3 分钟回落计时
        if (this.mode === 'pet') this.enterPetForm2();
        // RGB 染色 + 视效（两者兼容，同时作用）
        this.applyMorphVisual(morph, target);

        // 恢复时机：音效与视频都结束后恢复（有其一则等它结束，两者都有则等较晚者）
        this._morphPendingRestore = 0;
        let hasResource = false;

        if (data.soundBase64) {
            hasResource = true;
            this._morphPendingRestore++;
            this.playMorphAudio(data.soundBase64, data.soundMime, target);
        }
        // 变身动画视频仅在全屏模式下播放（小窗 / 终端模式不播放视频，音效、染色与视效仍生效）
        if (data.videoPath && this.mode === 'fullscreen') {
            hasResource = true;
            this._morphPendingRestore++;
            this.playMorphVideo(data.videoPath, target);
        }

        if (!hasResource) {
            // 无音效无视频：染色 + 视效用兜底默认时长后恢复
            clearTimeout(this._morphVisualTimer);
            this._morphVisualTimer = setTimeout(() => this.restoreMorphVisual(target), 1200);
        }
    }

    /** 变身资源（音效/视频）结束：两者都结束后恢复原色 */
    morphResourceEnded(target) {
        if (this._morphPendingRestore > 0) this._morphPendingRestore--;
        if (this._morphPendingRestore <= 0) this.restoreMorphVisual(target);
    }

    /**
     * 当前模式作用目标（动画施加对象，取「容器」避免覆盖元素自身的 transform 定位）：
     *   - pet：终端最上层角色所在的 #pet-layers 容器（图2 叠在图1 上）
     *   - fullscreen / windowed：#wallpaper-stage 容器（壁纸画面）
     * RGB 染色仍由 animationLoop 直接写到 this.wallpaperImage / this.petLayerImage。
     */
    getMorphTarget() {
        return this.mode === 'pet' ? this.petLayers : this.wallpaperStage;
    }

    /** RGB 染色 + 视效（不自行恢复，恢复时机由调用方决定：音效/视频结束 / 兜底定时器） */
    applyMorphVisual(morph, target) {
        const color = morph.color || null;
        const effect = morph.effect || '';

        // RGB 染色：animationLoop 每帧读取 morphColor 拼进滤镜，恢复时置 null 恢复原色
        if (color) this.morphColor = color;
        // 彩色变幻：开启后循环流动所有颜色（忽略固定色相）
        this.morphColorFlow = !!morph.colorFlow;

        // 视效（作用于最上层元素，CSS 类见 wallpaper.css；空 = 无）
        this.playMorphAnimation(target, effect);
    }

    /** 恢复变身：清除染色 + 动画类，恢复原色 */
    restoreMorphVisual(target) {
        clearTimeout(this._morphVisualTimer);
        this._morphVisualTimer = null;
        this.morphColor = null;
        this.morphColorFlow = false;
        this.clearMorphAnimation(target);
    }

    /**
     * 视效动画：目前支持 flash / shake / glow / pulse（空 = 无动画）。
     * 留改造空间：后续可为不同变身添加专属视效，只需在此处按 effect 名分发 class。
     */
    playMorphAnimation(target, animation) {
        if (!target || !animation) return;
        this.clearMorphAnimation(target);
        const map = { flash: 'morph-flash', shake: 'morph-shake', glow: 'morph-glow', pulse: 'morph-pulse' };
        const cls = map[animation];
        if (!cls) return;
        // reflow 重启动画（连续触发同一变身时也要重新播放）
        void target.offsetWidth;
        target.classList.add(cls);
    }

    clearMorphAnimation(target) {
        if (!target) return;
        target.classList.remove('morph-flash', 'morph-shake', 'morph-glow', 'morph-pulse');
    }

    /** 播放变身音效：复用 TTS 的音频上下文 + 能量分析，音效能量 → 亮度（音频响应）；音效结束恢复染色 */
    playMorphAudio(base64, mime, target) {
        this.stopMorphAudio();
        try {
            this._morphAudioUrl = this.toBlobUrl(base64, mime || 'audio/wav');
            const audio = new Audio(this._morphAudioUrl);
            this._morphAudio = audio;

            this.ensureAudioContext().then((ctxReady) => {
                if (ctxReady && this._morphAudio === audio) {
                    try {
                        const gain = this.ttsContext.createGain();
                        gain.gain.value = 1.0;
                        const source = this.ttsContext.createMediaElementSource(audio);
                        source.connect(gain);
                        gain.connect(this.ttsAnalyser);
                    } catch (e) {
                        console.warn('[Wallpaper] 变身音效 MediaElementSource 失败:', e.message);
                    }
                }
                // 音效播放期间能量 → 亮度（与 TTS 亮度响应一致）
                if (this._morphAudio === audio) this.startEnergyTracking();
            });

            audio.onended = () => {
                // 音效结束（整个音频播完）：恢复亮度；染色等音效/视频都结束后恢复
                if (!this.ttsPlaying) this.stopEnergyTracking();
                this.stopMorphAudio();
                this.morphResourceEnded(target);
            };
            audio.onerror = () => {
                if (!this.ttsPlaying) this.stopEnergyTracking();
                this.stopMorphAudio();
                this.morphResourceEnded(target);
            };

            audio.play().catch((e) => {
                console.warn('[Wallpaper] 变身音效播放失败:', e.message);
                this.stopMorphAudio();
                this.morphResourceEnded(target);
            });
        } catch (e) {
            console.error('[Wallpaper] 变身音效播放异常:', e);
            this.stopMorphAudio();
            this.morphResourceEnded(target);
        }
    }

    /** 播放变身动画视频：file:// 加载，变亮混合模式叠加（见 #morph-video 样式），播完隐藏 */
    playMorphVideo(videoPath, target) {
        this.stopMorphVideo();
        const video = this.morphVideo;
        if (!video) {
            this.morphResourceEnded(target);
            return;
        }
        const url = this.toFileUrl(videoPath);
        video.onended = () => {
            this.stopMorphVideo();
            this.morphResourceEnded(target);
        };
        video.onerror = () => {
            console.warn('[Wallpaper] 变身动画视频加载失败:', videoPath);
            this.stopMorphVideo();
            this.morphResourceEnded(target);
        };
        video.src = url;
        video.hidden = false;
        video.muted = true; // 静音：音效由 morph.sound 单独播放，且静音允许自动播放
        video.currentTime = 0;
        video.play().catch((e) => {
            console.warn('[Wallpaper] 变身动画视频播放失败:', e.message);
            this.stopMorphVideo();
            this.morphResourceEnded(target);
        });
    }

    stopMorphVideo() {
        const video = this.morphVideo;
        if (!video) return;
        try { video.onended = null; } catch (e) { /* 忽略 */ }
        try { video.onerror = null; } catch (e) { /* 忽略 */ }
        try { video.pause(); } catch (e) { /* 忽略 */ }
        video.removeAttribute('src');
        video.hidden = true;
    }

    stopMorphAudio() {
        if (this._morphAudio) {
            try { this._morphAudio.onended = null; } catch (e) { /* 忽略 */ }
            try { this._morphAudio.onerror = null; } catch (e) { /* 忽略 */ }
            try { this._morphAudio.pause(); } catch (e) { /* 忽略 */ }
            this._morphAudio = null;
        }
        if (this._morphAudioUrl) {
            URL.revokeObjectURL(this._morphAudioUrl);
            this._morphAudioUrl = null;
        }
    }

    // ============================================================
    // 关键词特效
    // ============================================================

    playEffect(effectName, color, duration) {
        if (!effectName) return;
        this.effectOverlay.className = 'effect-overlay';
        this.effectOverlay.style.backgroundColor = color || '';
        void this.effectOverlay.offsetWidth; // reflow 重启动画
        this.effectOverlay.classList.add(effectName);

        // 特效时长固定跟随 CSS 动画（最长 glow 0.8s），不再由配置的 duration 控制
        const dur = duration || 900;
        setTimeout(() => {
            this.effectOverlay.className = 'effect-overlay';
            this.effectOverlay.style.backgroundColor = '';
        }, dur + 100);
    }
}

/**
 * 把任意十六进制颜色映射为「sepia + hue-rotate + saturate」单色滤镜（近似该色相），
 * 用于变身 RGB 染色：滤镜会跟随图像 alpha（透明终端不染色到背景），且不干扰亮度滤镜。
 * 只染色相/饱和度，不碰亮度——亮度由前端 audio 响应的 brightness() 完全驱动，
 * 这样变身期间颜色持续保持，同时随音频能量做亮度呼吸（不会因固定亮度把颜色冲淡）。
 */
function tintFilter(hex) {
    const { h, s } = hexToHsl(hex);
    // sepia 基准色相约为 42°，用 hue-rotate 补偿到目标色相
    const rotate = Math.round(h - 42);
    // 饱和度越高颜色越纯（sepia 已去饱和，这里拉回目标色的饱和度）
    const sat = Math.round(2 + s * 3);
    return `sepia(1) saturate(${sat}) hue-rotate(${rotate}deg)`;
}

// RGB 彩色变幻：一个完整色环的循环周期（毫秒），越大越慢
const RAINBOW_CYCLE_MS = 4000;

function hexToHsl(hex) {
    let r = 0, g = 0, b = 0;
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (m) {
        const n = parseInt(m[1], 16);
        r = (n >> 16) & 255;
        g = (n >> 8) & 255;
        b = n & 255;
    }
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            default: h = (r - g) / d + 4; break;
        }
        h *= 60;
    }
    return { h, s, l };
}

const renderer = new WallpaperRenderer();
