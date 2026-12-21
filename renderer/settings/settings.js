// settings.js - 设置面板逻辑
// 职责：5个设置页面的数据读写 + 表单交互 + 保存

class SettingsApp {
    constructor() {
        this.config = null;
        this.selectedMorphIndex = -1;
        this.selectedPersonaId = null;   // 人设：当前编辑选中的人设 id
        this.wallpaperRunning = false;
        this.wallpaperPhase = 'idle';
        this.savingWallpaperConfig = false;
        this.previewAudio = null;   // 试听音频实例（同一时间只播一段）

        this.init();
    }

    async init() {
        // 加载配置
        try {
            const result = await window.settingsAPI.getConfig();
            if (result.success) {
                this.config = result.config;
            }
        } catch (e) {
            console.error('[Settings] 加载配置失败:', e);
            this.showToast('加载配置失败', 'error');
            return;
        }

        this.setupNavigation();
        this.setupWindowControls();
        this.setupServicesPage();
        this.setupCharacterPage();
        this.setupTTSPage();
        this.setupLLMPage();
        this.setupWallpaperPage();
        this.setupDisplayPage();
        this.setupWallpaperLauncher();
        this.setupWallpaperLibrary();
        this.setupMorphsPage();
        this.setupFeaturesPage();
        this.setupSaveButton();
        this.setupQuitButton();
        this.setupRelaunchButton();
        this.setupFileBrowse();
        this.setupConfigListener();
        this.setupTypingReport();

        // 重复双击 bat 时提示：当前仍是原实例，新代码需点「重启应用」
        if (window.settingsAPI.onSecondInstanceNotice) {
            window.settingsAPI.onSecondInstanceNotice(() => {
                this.showToast('应用已在运行中，当前窗口属于原实例。若要加载新代码，请点「重启应用」', 'info');
            });
        }

        // 加载所有页面的当前值
        this.loadAllValues();

        console.log('[Settings] 设置面板已启动');
    }

    // ============================================================
    // 输入状态上报：输入控件聚焦时告知主进程，全局 T/Q 键避让打字
    // ============================================================

    setupTypingReport() {
        if (!window.settingsAPI.setTypingState) return;
        const isInput = (el) => el && el.matches && el.matches('input, textarea, select');
        document.addEventListener('focusin', (e) => {
            if (isInput(e.target)) window.settingsAPI.setTypingState(true);
        });
        document.addEventListener('focusout', (e) => {
            if (isInput(e.target)) window.settingsAPI.setTypingState(false);
        });
    }

    // ============================================================
    // 导航
    // ============================================================

    setupNavigation() {
        const navItems = document.querySelectorAll('.nav-item');
        const pages = document.querySelectorAll('.page');
        const manual = document.getElementById('unite-manual-player');
        const manualNav = document.querySelector('[data-page="unite-manual"]');
        manualNav.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            manualNav.click();
        });

        navItems.forEach(item => {
            item.addEventListener('click', () => {
                const targetPage = item.dataset.page;

                navItems.forEach(nav => nav.classList.remove('active'));
                item.classList.add('active');

                pages.forEach(page => page.classList.remove('active'));
                document.getElementById(`page-${targetPage}`).classList.add('active');

                if (targetPage === 'unite-manual') {
                    if (!manual.hasAttribute('src')) manual.src = manual.dataset.src;
                } else if (manual.hasAttribute('src')) {
                    manual.removeAttribute('src');
                }
            });
        });
    }

    // ============================================================
    // 无边框标题栏窗口控制（最小化 / 最大化还原 / 关闭）
    // ============================================================

    setupWindowControls() {
        const api = window.settingsAPI;
        if (!api || !api.minimizeWindow) return;

        document.getElementById('tb-min').addEventListener('click', () => api.minimizeWindow());
        document.getElementById('tb-max').addEventListener('click', () => api.toggleMaximize());
        document.getElementById('tb-close').addEventListener('click', () => api.closeWindow());

        if (!api.onMaximizeState) return;
        api.onMaximizeState((maximized) => {
            const btn = document.getElementById('tb-max');
            if (!btn) return;
            if (maximized) {
                btn.title = '还原';
                btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="10" height="10"></rect><path d="M6 8 V6 a2 2 0 0 1 2 -2 h10 a2 2 0 0 1 2 2 v10 a2 2 0 0 1 -2 2 h-2"></path></svg>';
            } else {
                btn.title = '最大化';
                btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="5" width="14" height="14"></rect></svg>';
            }
        });
    }

    // ============================================================
    // 角色设定页
    // ============================================================

    setupCharacterPage() {
        // 人设列表：添加 / 删除 / 设为当前
        document.getElementById('btn-add-persona').addEventListener('click', () => this.addPersona());
        document.getElementById('btn-delete-persona').addEventListener('click', () => this.deletePersona());
        document.getElementById('btn-use-persona').addEventListener('click', () => this.usePersona());

        // 编辑区实时更新
        ['persona-name', 'persona-text'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.updateSelectedPersona());
        });
    }

    // 人设库：确保 personas 数组存在并返回
    _ensurePersonas() {
        if (!this.config.character) this.config.character = {};
        if (!Array.isArray(this.config.character.personas)) this.config.character.personas = [];
        return this.config.character.personas;
    }

    renderPersonaList() {
        const list = document.getElementById('persona-list');
        if (!list) return;
        list.innerHTML = '';
        const personas = this._ensurePersonas();
        const activeId = this.config.character.activePersonaId;

        personas.forEach((p) => {
            const item = document.createElement('div');
            item.className = 'anim-item';
            if (p.id === this.selectedPersonaId) item.classList.add('selected');
            const isActive = p.id === activeId;
            const isDefault = p.deletable === false;
            item.innerHTML = `
                <span class="anim-item-keyword">${this.escapeHtml(p.name || '未命名')}${isActive ? ' · 使用中' : ''}</span>
                <span class="anim-item-type">${isDefault ? '默认 · 不可删除' : '可删除'}</span>
            `;
            item.addEventListener('click', () => this.selectPersona(p.id));
            list.appendChild(item);
        });
    }

    selectPersona(id) {
        this.selectedPersonaId = id;
        const persona = this._ensurePersonas().find(p => p.id === id);
        if (!persona) { this.clearPersonaForm(); return; }
        document.getElementById('persona-name').value = persona.name || '';
        document.getElementById('persona-text').value = persona.text || persona.persona || '';
        document.getElementById('btn-delete-persona').disabled = persona.deletable === false;
        this.renderPersonaList();
    }

    updateSelectedPersona() {
        if (!this.selectedPersonaId) return;
        const persona = this._ensurePersonas().find(p => p.id === this.selectedPersonaId);
        if (!persona) return;
        persona.name = document.getElementById('persona-name').value;
        persona.text = document.getElementById('persona-text').value;
        // 若正在编辑的是当前激活人设，同步旧字段 persona 以便 core 兼容
        if (persona.id === this.config.character.activePersonaId) {
            this.config.character.persona = persona.text;
        }
        this.renderPersonaList();
    }

    addPersona() {
        const personas = this._ensurePersonas();
        const newPersona = { id: 'persona-' + Date.now(), name: '新人设', text: '', deletable: true };
        personas.push(newPersona);
        this.renderPersonaList();
        this.selectPersona(newPersona.id);
    }

    deletePersona() {
        if (!this.selectedPersonaId) return;
        const personas = this._ensurePersonas();
        const idx = personas.findIndex(p => p.id === this.selectedPersonaId);
        if (idx < 0) return;
        if (personas[idx].deletable === false) {
            this.showToast('默认人设（艾克斯奥特曼）不可删除', 'error');
            return;
        }
        const wasActive = personas[idx].id === this.config.character.activePersonaId;
        personas.splice(idx, 1);
        if (wasActive && personas.length) {
            this.config.character.activePersonaId = personas[0].id;
            this.config.character.persona = personas[0].text || '';
        }
        this.selectedPersonaId = null;
        this.clearPersonaForm();
        this.renderPersonaList();
        this.showToast('已删除人设', 'info');
    }

    usePersona() {
        if (!this.selectedPersonaId) return;
        const persona = this._ensurePersonas().find(p => p.id === this.selectedPersonaId);
        if (!persona) return;
        this.config.character.activePersonaId = persona.id;
        this.config.character.persona = persona.text || persona.persona || '';
        this.renderPersonaList();
        this.showToast('已设为当前人设：' + (persona.name || '未命名'), 'success');
    }

    clearPersonaForm() {
        document.getElementById('persona-name').value = '';
        document.getElementById('persona-text').value = '';
        document.getElementById('btn-delete-persona').disabled = false;
    }

    loadCharacterValues() {
        const char = this.config.character || {};
        const ui = this.config.ui || {};
        const labels = ui.subtitle_labels || {};

        document.getElementById('char-name').value = char.name || '';

        // 人设列表：默认选中当前激活项
        const personas = this._ensurePersonas();
        const activeId = char.activePersonaId || (personas.length ? personas[0].id : null);
        this.config.character.activePersonaId = activeId;
        this.selectedPersonaId = activeId;
        this.renderPersonaList();
        if (activeId) this.selectPersona(activeId);

        document.getElementById('char-intro').value = ui.intro_text || '';
        document.getElementById('label-user').value = labels.user || '用户';
        document.getElementById('label-ai').value = labels.ai || 'AI助手';
    }

    collectCharacterValues() {
        const personas = this._ensurePersonas();
        const activePersona = personas.find(p => p.id === this.config.character.activePersonaId) || personas[0];
        return {
            character: {
                name: document.getElementById('char-name').value,
                persona: activePersona ? (activePersona.text || activePersona.persona || '') : '',
                personas,
                activePersonaId: this.config.character.activePersonaId || (activePersona ? activePersona.id : '')
            },
            ui: {
                intro_text: document.getElementById('char-intro').value,
                subtitle_labels: {
                    enabled: true,
                    user: document.getElementById('label-user').value,
                    ai: document.getElementById('label-ai').value
                }
            }
        };
    }

    // ============================================================
    // TTS 模型页
    // ============================================================

    setupTTSPage() {
        const providerSelect = document.getElementById('tts-provider');
        providerSelect.addEventListener('change', () => {
            this.toggleTTSSections();
        });

        // IndexTTS 说话人模型（LoRA）：刷新 / 导入目录
        document.getElementById('btn-refresh-speakers').addEventListener('click', () => {
            this.refreshSpeakers(document.getElementById('tts-speaker').value);
        });
        document.getElementById('btn-import-speaker').addEventListener('click', async () => {
            const res = await window.settingsAPI.importSpeaker();
            if (res && res.success) {
                this.showToast('说话人模型已导入: ' + res.name, 'success');
                await this.refreshSpeakers(res.name);
            } else if (res && !res.canceled) {
                this.showToast(res.error || '导入失败', 'error');
            }
        });

        // IndexTTS 参考音频库：刷新 / 选择
        document.getElementById('btn-refresh-voices').addEventListener('click', () => {
            this.refreshVoices(document.getElementById('tts-refer-audio').value);
        });
        document.getElementById('tts-refer-voice').addEventListener('change', (e) => {
            if (e.target.value) {
                document.getElementById('tts-refer-audio').value = e.target.value;
            }
        });

        // 内置预设参考音频：刷新 / 选择（选择后复制到 voices 并设为当前参考音频）
        document.getElementById('btn-refresh-presets').addEventListener('click', () => {
            this.refreshPresetVoices();
        });
        document.getElementById('tts-preset-voice').addEventListener('change', async (e) => {
            const name = e.target.value;
            if (!name) return;
            const res = await window.settingsAPI.applyPresetVoice(name);
            if (res && res.success) {
                document.getElementById('tts-refer-audio').value = res.name;
                this.showToast('已应用预设参考音频: ' + res.name, 'success');
                await this.refreshVoices(res.name);
            } else {
                this.showToast((res && res.error) || '应用预设失败', 'error');
            }
        });

        // 试听：内置预设参考音频 / IndexTTS 音频库
        document.getElementById('btn-play-preset').addEventListener('click', () => {
            this.playVoicePreview('preset');
        });
        document.getElementById('btn-play-voice').addEventListener('click', () => {
            this.playVoicePreview('voice');
        });

        // 云端 TTS 测试合成（用页面当前配置试听一句，不保存）
        document.getElementById('btn-test-cloud-tts').addEventListener('click', () => {
            this.testCloudTTS();
        });
    }

    /** 刷新 IndexTTS 说话人模型下拉框 */
    async refreshSpeakers(selected) {
        try {
            const res = await window.settingsAPI.listSpeakers();
            const sel = document.getElementById('tts-speaker');
            const list = (res && res.success && Array.isArray(res.speakers) && res.speakers.length)
                ? res.speakers
                : ['default'];
            sel.innerHTML = list.map(s => `<option value="${s}">${s}</option>`).join('');
            if (selected && list.includes(selected)) sel.value = selected;
            return list;
        } catch (e) {
            console.warn('[Settings] 刷新说话人列表失败:', e);
            return ['default'];
        }
    }

    /** 刷新 IndexTTS 参考音频库下拉框 */
    async refreshVoices(selected) {
        try {
            const res = await window.settingsAPI.listVoices();
            const sel = document.getElementById('tts-refer-voice');
            const list = (res && res.success && Array.isArray(res.voices)) ? res.voices : [];
            sel.innerHTML = '<option value="">（选择音频库中的参考音频）</option>'
                + list.map(v => `<option value="${v}">${v}</option>`).join('');

            const current = selected || document.getElementById('tts-refer-audio').value;
            const match = list.find(v => v === current)
                || list.find(v => v.replace(/\.\w+$/i, '') === current);
            if (match) {
                sel.value = match;
                document.getElementById('tts-refer-audio').value = match;
            }
            return list;
        } catch (e) {
            console.warn('[Settings] 刷新音频库失败:', e);
            return [];
        }
    }

    /** 刷新内置预设参考音频下拉框 */
    async refreshPresetVoices() {
        try {
            const res = await window.settingsAPI.listPresetVoices();
            const sel = document.getElementById('tts-preset-voice');
            const list = (res && res.success && Array.isArray(res.voices)) ? res.voices.map(v => v.name) : [];
            sel.innerHTML = '<option value="">（选择内置预设参考音频）</option>'
                + list.map(n => `<option value="${n}">${n}</option>`).join('');
            console.log('[Settings] 内置预设参考音频数量:', list.length);
            return list;
        } catch (e) {
            console.warn('[Settings] 刷新预设音频失败:', e);
            return [];
        }
    }

    /** 试听参考音频：source = preset（内置预设） / voice（IndexTTS 音频库） */
    async playVoicePreview(source) {
        const selectId = source === 'preset' ? 'tts-preset-voice' : 'tts-refer-voice';
        const name = document.getElementById(selectId).value;
        if (!name) {
            this.showToast('请先在下拉框中选择一个参考音频', 'error');
            return;
        }
        try {
            const res = await window.settingsAPI.playVoice(source, name);
            if (res && res.success && res.dataUrl) {
                this.playAudioDataUrl(res.dataUrl, res.name || name);
            } else {
                this.showToast((res && res.error) || '试听失败', 'error');
            }
        } catch (e) {
            this.showToast('试听失败: ' + e.message, 'error');
        }
    }

    /** 用 dataURL 播放音频（同一时间只播一段，新试听会顶掉旧的） */
    playAudioDataUrl(dataUrl, name) {
        if (this.previewAudio) {
            this.previewAudio.pause();
            this.previewAudio.src = '';
        }
        const audio = new Audio(dataUrl);
        this.previewAudio = audio;
        audio.onerror = () => this.showToast('音频解码失败: ' + name, 'error');
        audio.play().then(() => {
            console.log('[Settings] 开始试听:', name);
        }).catch((e) => {
            this.showToast('播放失败: ' + e.message, 'error');
        });
    }

    /** 云端 TTS 试听测试：用页面当前配置临时合成一句（不保存），成功后直接播放 */
    async testCloudTTS() {
        const btn = document.getElementById('btn-test-cloud-tts');
        const statusEl = document.getElementById('tts-cloud-test-status');
        const setStatus = (text, color) => {
            if (!statusEl) return;
            statusEl.textContent = text;
            statusEl.style.color = color || '';
        };
        if (btn) { btn.disabled = true; btn.textContent = '合成中...'; }
        setStatus('正在合成测试语音...');
        try {
            const ttsConfig = this.collectTTSValues().character.tts;
            const res = await window.settingsAPI.ttsTest(ttsConfig);
            if (res && res.success && res.dataUrl) {
                setStatus('合成成功，正在播放（确认没问题后点「保存」）', '#3c763d');
                this.playAudioDataUrl(res.dataUrl, '云端 TTS 测试');
            } else {
                const msg = (res && res.error) || '未知错误';
                setStatus('合成失败: ' + msg, '#d9534f');
                this.showToast('测试合成失败: ' + msg, 'error');
            }
        } catch (e) {
            setStatus('测试失败: ' + e.message, '#d9534f');
            this.showToast('测试失败: ' + e.message, 'error');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '测试合成（试听一句）'; }
        }
    }

    toggleTTSSections() {
        const provider = document.getElementById('tts-provider').value;
        const localSection = document.getElementById('tts-local-section');
        const cloudSection = document.getElementById('tts-cloud-section');

        // 每个云端厂商的字段含义不同：切换时同步标签、占位符、默认值和帮助文案
        const urlEl = document.getElementById('tts-cloud-url');
        const keyEl = document.getElementById('tts-cloud-key');
        const modelEl = document.getElementById('tts-cloud-model');
        const voiceEl = document.getElementById('tts-cloud-voice');
        const helpEl = document.getElementById('tts-cloud-help');
        const urlLabel = document.getElementById('tts-cloud-url-label');
        const keyLabel = document.getElementById('tts-cloud-key-label');
        const modelLabel = document.getElementById('tts-cloud-model-label');
        const voiceLabel = document.getElementById('tts-cloud-voice-label');
        const modelGroup = document.getElementById('tts-cloud-model-group');
        const aliyunGroup = document.getElementById('tts-cloud-aliyun-group');

        // 各厂商默认值：只填补「空值或等于其它厂商默认值」的输入框，避免覆盖用户自定义
        const DEFAULTS = {
            'cloud-siliconflow': { url: 'https://api.siliconflow.cn', model: 'FunAudioLLM/CosyVoice2-0.5B', voice: 'alex' },
            'cloud-openai': { url: 'https://api.openai.com', model: 'gpt-4o-mini-tts', voice: 'alloy' },
            'cloud-volcengine': { url: 'https://voice.cn-beijing.volces.com', model: 'doubao-seed-tts-3.0', voice: '' },
            'cloud-aliyun': { url: '', model: '', voice: '' }
        };
        const DEFAULTS_BY_KEY = { url: [], model: [], voice: [] };
        Object.values(DEFAULTS).forEach(d => {
            if (d.url) DEFAULTS_BY_KEY.url.push(d.url);
            if (d.model) DEFAULTS_BY_KEY.model.push(d.model);
            if (d.voice) DEFAULTS_BY_KEY.voice.push(d.voice);
        });
        const fill = (el, key, value) => {
            const norm = v => String(v || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
            if (!el || !value) return;
            const cur = norm(el.value);
            if (!cur || DEFAULTS_BY_KEY[key].map(norm).includes(cur)) el.value = value;
        };

        // 恢复各字段的通用展示（随后按厂商覆盖）
        if (modelGroup) modelGroup.style.display = '';
        if (aliyunGroup) aliyunGroup.style.display = 'none';
        if (urlLabel) urlLabel.textContent = '接口地址 / Base URL';
        if (keyLabel) keyLabel.textContent = 'API Key';
        if (modelLabel) modelLabel.textContent = '模型';
        if (voiceLabel) voiceLabel.textContent = '音色 ID';
        if (urlEl) urlEl.placeholder = 'https://api.siliconflow.cn';
        if (keyEl) keyEl.placeholder = 'sk-...';
        if (modelEl) modelEl.placeholder = 'FunAudioLLM/CosyVoice2-0.5B';
        if (voiceEl) voiceEl.placeholder = '音色ID';
        if (helpEl) helpEl.textContent = '走 POST {地址}/v1/audio/speech，兼容 SiliconFlow、dmxapi 等 OpenAI 风格服务（地址带 /v1 也可以）';

        if (provider === 'cloud-volcengine') {
            if (keyLabel) keyLabel.textContent = 'API Key（X-Api-Key）';
            if (voiceLabel) voiceLabel.textContent = '音色 ID（voice_id）';
            if (urlEl) urlEl.placeholder = 'https://voice.cn-beijing.volces.com';
            if (keyEl) keyEl.placeholder = '火山方舟 / 豆包语音的 API Key';
            if (modelEl) modelEl.placeholder = 'doubao-seed-tts-3.0';
            if (voiceEl) voiceEl.placeholder = 'voice_id（如 zh_female_wanwanxiaohe_moon_bigtts）';
            if (helpEl) helpEl.textContent = '火山方舟 / 豆包 Seed TTS 3.0：POST {地址}/api/v3/text-to-speech/{音色ID}/streaming，Header 用 X-Api-Key；音色 ID 填 voice_id，模型默认 doubao-seed-tts-3.0';
        } else if (provider === 'cloud-aliyun') {
            if (urlLabel) urlLabel.textContent = '接口地址（阿里云固定网关，可留空）';
            if (keyLabel) keyLabel.textContent = 'Token（可留空，填 AK/SK 自动获取）';
            if (modelGroup) modelGroup.style.display = 'none';
            if (aliyunGroup) aliyunGroup.style.display = 'block';
            if (voiceLabel) voiceLabel.textContent = 'AppKey';
            if (urlEl) urlEl.placeholder = '（可留空）';
            if (keyEl) keyEl.placeholder = '留空则用下方 AK/SK 自动获取 Token';
            if (voiceEl) voiceEl.placeholder = '阿里云语音 AppKey';
            if (helpEl) helpEl.textContent = '阿里云智能语音交互 NLS：AppKey + Token；Token 24 小时有效，填 AccessKeyId/Secret 会自动换取并缓存';
        } else if (provider === 'cloud-openai') {
            if (modelEl) modelEl.placeholder = 'gpt-4o-mini-tts / tts-1';
            if (voiceEl) voiceEl.placeholder = 'alloy / nova / shimmer';
            if (helpEl) helpEl.textContent = '任何 OpenAI 兼容的语音接口：POST {地址}/v1/audio/speech（地址带 /v1 也可以）';
        }

        const def = DEFAULTS[provider];
        if (def) {
            fill(urlEl, 'url', def.url);
            fill(modelEl, 'model', def.model);
            fill(voiceEl, 'voice', def.voice);
        }

        if (provider === 'local') {
            localSection.style.display = 'block';
            cloudSection.style.display = 'none';
        } else {
            localSection.style.display = 'none';
            cloudSection.style.display = 'block';
        }
    }

    loadTTSValues() {
        const tts = this.config.character?.tts || {};
        document.getElementById('tts-provider').value = tts.provider || 'local';
        document.getElementById('tts-local-url').value = tts.localUrl || 'http://127.0.0.1:9005';
        document.getElementById('tts-text-lang').value = tts.textLanguage || 'auto';
        document.getElementById('tts-index-root').value = tts.indexRoot || '';
        document.getElementById('tts-diffusion-steps').value = tts.diffusionSteps || 25;
        document.getElementById('tts-duration-factor').value = tts.durationFactor || 1.0;
        document.getElementById('tts-auto-tune').checked = tts.autoTune !== false;
        document.getElementById('tts-fp16').checked = tts.fp16 !== false;

        // 参考音频：优先显示 IndexTTS 音色库中的文件名
        const referName = tts.referAudioName
            || (tts.referAudioPath ? (tts.referAudioPath.split(/[\\/]/).pop() || '') : '');
        document.getElementById('tts-refer-audio').value = referName;
        document.getElementById('tts-cloud-url').value = tts.cloudApiUrl || '';
        document.getElementById('tts-cloud-key').value = tts.cloudApiKey || '';
        document.getElementById('tts-cloud-model').value = tts.cloudModel || '';
        document.getElementById('tts-cloud-voice').value = tts.cloudVoice || '';
        document.getElementById('tts-cloud-ak-id').value = tts.cloudAccessKeyId || '';
        document.getElementById('tts-cloud-ak-secret').value = tts.cloudAccessKeySecret || '';

        // 异步拉取 IndexTTS 说话人/音色库（不阻塞首屏）
        this.refreshSpeakers(tts.speaker || 'default');
        this.refreshVoices(referName);
        this.refreshPresetVoices();

        // ASR
        const asr = this.config.asr || {};
        document.getElementById('asr-enabled').checked = asr.enabled !== false;
        document.getElementById('asr-url').value = asr.asr_url || 'http://127.0.0.1:1000/v1/upload_audio';
        document.getElementById('asr-language').value = asr.language || 'auto';
        document.getElementById('asr-ptt-enabled').checked = asr.ptt_enabled !== false;

        this.toggleTTSSections();
    }

    /** 云端地址规范化：缺协议补 https://（用户常只填域名，axios 会报 ERR_INVALID_URL） */
    normalizeCloudUrl(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        return /^https?:\/\//i.test(s) ? s : 'https://' + s;
    }

    collectTTSValues() {
        // 保留未在界面暴露的字段（indexModelDir / preloadSpeaker / accel / qwenEmo 等）
        const existing = this.config.character?.tts || {};
        return {
            character: {
                tts: {
                    ...existing,
                    provider: document.getElementById('tts-provider').value,
                    engine: 'indextts',
                    localUrl: document.getElementById('tts-local-url').value,
                    textLanguage: document.getElementById('tts-text-lang').value,
                    indexRoot: document.getElementById('tts-index-root').value,
                    speaker: document.getElementById('tts-speaker').value || 'default',
                    referAudioName: document.getElementById('tts-refer-audio').value.trim(),
                    referText: existing.referText || '',
                    referLanguage: existing.referLanguage || 'ja',
                    autoTune: document.getElementById('tts-auto-tune').checked,
                    diffusionSteps: parseInt(document.getElementById('tts-diffusion-steps').value, 10) || 25,
                    durationFactor: parseFloat(document.getElementById('tts-duration-factor').value) || 1.0,
                    fp16: document.getElementById('tts-fp16').checked,
                    cloudApiUrl: this.normalizeCloudUrl(document.getElementById('tts-cloud-url').value),
                    cloudApiKey: document.getElementById('tts-cloud-key').value,
                    cloudModel: document.getElementById('tts-cloud-model').value,
                    cloudVoice: document.getElementById('tts-cloud-voice').value,
                    cloudAccessKeyId: (document.getElementById('tts-cloud-ak-id') || {}).value || '',
                    cloudAccessKeySecret: (document.getElementById('tts-cloud-ak-secret') || {}).value || ''
                }
            },
            asr: {
                enabled: document.getElementById('asr-enabled').checked,
                asr_url: document.getElementById('asr-url').value,
                language: document.getElementById('asr-language').value,
                ptt_enabled: document.getElementById('asr-ptt-enabled').checked,
                ptt_key: 'T'
            }
        };
    }

    // ============================================================
    // LLM 配置页
    // ============================================================

    setupLLMPage() {
        // 切换本地/云端
        document.querySelectorAll('input[name="llm-active"]').forEach(radio => {
            radio.addEventListener('change', () => {
                this.toggleLLMSections();
            });
        });

        // 温度滑块
        const localTemp = document.getElementById('llm-local-temp');
        const localTempVal = document.getElementById('llm-temp-value');
        localTemp.addEventListener('input', () => {
            localTempVal.textContent = parseFloat(localTemp.value).toFixed(1);
        });

        const cloudTemp = document.getElementById('llm-cloud-temp');
        const cloudTempVal = document.getElementById('llm-cloud-temp-value');
        if (cloudTempVal) {
            cloudTemp.addEventListener('input', () => {
                cloudTempVal.textContent = parseFloat(cloudTemp.value).toFixed(1);
            });
        }

        // 测试连接按钮
        document.getElementById('btn-test-local-llm').addEventListener('click', () => {
            this.testLLMConnection('local');
        });
        document.getElementById('btn-test-cloud-llm').addEventListener('click', () => {
            this.testLLMConnection('cloud');
        });

        // 获取模型列表按钮（api_url + api_key → 自动拉取平台可用模型）
        document.getElementById('btn-fetch-local-models').addEventListener('click', () => {
            this.fetchModels('local');
        });
        document.getElementById('btn-fetch-cloud-models').addEventListener('click', () => {
            this.fetchModels('cloud');
        });

        // 保存 LLM 配置（仅保存本地/云端选择与各自参数，不影响其他页面）
        document.getElementById('btn-save-llm').addEventListener('click', () => {
            this.saveLLMConfig();
        });
    }

    toggleLLMSections() {
        const active = document.querySelector('input[name="llm-active"]:checked').value;
        document.getElementById('llm-local-section').style.display = active === 'local' ? 'block' : 'none';
        document.getElementById('llm-cloud-section').style.display = active === 'cloud' ? 'block' : 'none';
    }

    loadLLMValues() {
        const llm = this.config.llm || {};
        document.querySelector(`input[name="llm-active"][value="${llm.active || 'local'}"]`).checked = true;

        const local = llm.local || {};
        document.getElementById('llm-local-url').value = local.api_url || '';
        document.getElementById('llm-local-model').value = local.model || '';
        document.getElementById('llm-local-key').value = local.api_key || '';
        document.getElementById('llm-local-temp-enabled').checked = local.temperature_enabled || false;
        document.getElementById('llm-local-temp').value = local.temperature || 1.0;
        document.getElementById('llm-temp-value').textContent = (local.temperature || 1.0).toFixed(1);

        const cloud = llm.cloud || {};
        document.getElementById('llm-cloud-url').value = cloud.api_url || '';
        document.getElementById('llm-cloud-model').value = cloud.model || '';
        document.getElementById('llm-cloud-key').value = cloud.api_key || '';
        document.getElementById('llm-cloud-temp').value = cloud.temperature || 0.8;

        this.toggleLLMSections();
        this.updateLLMServiceCard();
    }

    collectLLMValues() {
        return {
            llm: {
                active: document.querySelector('input[name="llm-active"]:checked').value,
                local: {
                    api_url: document.getElementById('llm-local-url').value,
                    model: document.getElementById('llm-local-model').value,
                    api_key: document.getElementById('llm-local-key').value,
                    temperature_enabled: document.getElementById('llm-local-temp-enabled').checked,
                    temperature: parseFloat(document.getElementById('llm-local-temp').value)
                },
                cloud: {
                    api_url: document.getElementById('llm-cloud-url').value,
                    model: document.getElementById('llm-cloud-model').value,
                    api_key: document.getElementById('llm-cloud-key').value,
                    temperature: parseFloat(document.getElementById('llm-cloud-temp').value)
                }
            }
        };
    }

    /** 仅保存 LLM 配置（含本地/云端选择），不影响其他页面 */
    async saveLLMConfig() {
        const newConfig = this.deepMerge(this.config, this.collectLLMValues());
        try {
            const result = await window.settingsAPI.saveConfig(newConfig);
            if (result.success) {
                this.config = newConfig;
                const active = newConfig.llm?.active;
                this.showToast(`LLM 配置已保存（当前：${active === 'cloud' ? '云端' : '本地'}）`, 'success');
            } else {
                this.showToast(`保存失败: ${result.error}`, 'error');
            }
        } catch (e) {
            this.showToast(`保存失败: ${e.message}`, 'error');
        }
    }

    async testLLMConnection(type) {
        this.showToast('正在测试连接...', 'info');
        try {
            const result = await window.settingsAPI.testLLM({ type, config: this.collectLLMValues().llm });
            if (result.success) {
                this.showToast('连接成功!', 'success');
            } else {
                this.showToast(`连接失败: ${result.error}`, 'error');
            }
        } catch (e) {
            this.showToast(`测试失败: ${e.message}`, 'error');
        }
    }

    /** 用 api_url + api_key 拉取平台可用模型，填充到输入框的 datalist 建议列表 */
    async fetchModels(type) {
        const urlId = type === 'local' ? 'llm-local-url' : 'llm-cloud-url';
        const keyId = type === 'local' ? 'llm-local-key' : 'llm-cloud-key';
        const listId = type === 'local' ? 'llm-local-model-list' : 'llm-cloud-model-list';

        const url = document.getElementById(urlId).value.trim();
        const api_key = document.getElementById(keyId).value.trim();
        if (!url) {
            this.showToast('请先填写 API 地址', 'error');
            return;
        }

        this.showToast('正在获取模型列表...', 'info');
        try {
            const result = await window.settingsAPI.listModels({ url, api_key });
            const list = document.getElementById(listId);
            if (result.success) {
                list.innerHTML = '';
                result.models.forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m;
                    list.appendChild(opt);
                });
                this.showToast(`已获取 ${result.models.length} 个模型（${result.protocol || ''}）`, 'success');
            } else {
                this.showToast(`获取失败: ${result.error}`, 'error');
            }
        } catch (e) {
            this.showToast(`获取失败: ${e.message}`, 'error');
        }
    }

    // ============================================================
    // 壁纸设置页
    // ============================================================

    setupWallpaperPage() {
        const idleSlider = document.getElementById('wp-idle-brightness');
        const opacitySlider = document.getElementById('wp-opacity');
        const blurSlider = document.getElementById('wp-blur');
        const saturateSlider = document.getElementById('wp-saturate');
        const contrastSlider = document.getElementById('wp-contrast');

        idleSlider.addEventListener('input', () => {
            document.getElementById('wp-idle-val').textContent = parseFloat(idleSlider.value).toFixed(1);
        });

        // 按模式三套：激活亮度 + 平滑（实时更新数值标签 + 纳入预览联动）
        const modeSliders = [];
        ['fullscreen', 'windowed', 'pet'].forEach((m) => {
            const active = document.getElementById(`wp-active-brightness-${m}`);
            const smooth = document.getElementById(`wp-brightness-smooth-${m}`);
            if (active) {
                active.addEventListener('input', () => {
                    document.getElementById(`wp-active-val-${m}`).textContent = parseFloat(active.value).toFixed(1);
                });
                modeSliders.push(active);
            }
            if (smooth) {
                smooth.addEventListener('input', () => {
                    document.getElementById(`wp-smooth-val-${m}`).textContent = parseFloat(smooth.value).toFixed(2);
                });
                modeSliders.push(smooth);
            }
        });
        opacitySlider.addEventListener('input', () => {
            document.getElementById('wp-opacity-val').textContent = parseFloat(opacitySlider.value).toFixed(2);
        });
        blurSlider.addEventListener('input', () => {
            document.getElementById('wp-blur-val').textContent = parseFloat(blurSlider.value).toFixed(1);
        });
        saturateSlider.addEventListener('input', () => {
            document.getElementById('wp-saturate-val').textContent = parseFloat(saturateSlider.value).toFixed(2);
        });
        contrastSlider.addEventListener('input', () => {
            document.getElementById('wp-contrast-val').textContent = parseFloat(contrastSlider.value).toFixed(2);
        });

        // 实时预览（发送到壁纸窗口）
        const allSliders = [
            idleSlider, ...modeSliders,
            opacitySlider, blurSlider, saturateSlider, contrastSlider
        ];
        allSliders.forEach(slider => {
            slider.addEventListener('input', () => {
                this.sendWallpaperPreview();
                this.applyWallpaperPreview(false);
            });
            slider.addEventListener('change', () => this.sendWallpaperPreview());
        });

        document.getElementById('wp-blend-mode').addEventListener('change', () => {
            this.sendWallpaperPreview();
        });

        // 模拟 TTS 激活：预览亮度短暂跳到激活亮度再回落
        const ttsBtn = document.getElementById('btn-preview-tts');
        if (ttsBtn) {
            ttsBtn.addEventListener('click', () => {
                this.applyWallpaperPreview(true);
                clearTimeout(this._previewTtsTimer);
                this._previewTtsTimer = setTimeout(() => this.applyWallpaperPreview(false), 2000);
            });
        }

        // 初始化预览
        this.applyWallpaperPreview(false);
    }

    applyWallpaperPreview(active) {
        const img = document.getElementById('wallpaper-preview-img');
        if (!img) return;
        const idle = parseFloat(document.getElementById('wp-idle-brightness').value) || 1;
        const activeB = parseFloat(document.getElementById('wp-active-brightness-fullscreen').value) || 1.5;
        const blur = parseFloat(document.getElementById('wp-blur').value) || 0;
        const saturate = parseFloat(document.getElementById('wp-saturate').value) || 1;
        const contrast = parseFloat(document.getElementById('wp-contrast').value) || 1;
        const opacity = parseFloat(document.getElementById('wp-opacity').value) || 1;
        const brightness = active ? activeB : idle;
        img.style.filter = `brightness(${brightness}) blur(${blur}px) saturate(${saturate}) contrast(${contrast})`;
        img.style.opacity = opacity;
        const label = document.getElementById('preview-brightness-label');
        if (label) label.textContent = `${active ? 'TTS 激活' : '待机'}亮度 ${brightness.toFixed(1)}×`;
    }

    sendWallpaperPreview() {
        window.settingsAPI.sendWallpaperConfig(this.collectWallpaperValues().wallpaper);
    }

    loadWallpaperValues() {
        const wp = this.config.wallpaper || {};
        document.getElementById('wallpaper-image-path').value = wp.imagePath || '';
        document.getElementById('wp-idle-brightness').value = wp.idleBrightness || 1.0;
        document.getElementById('wp-idle-val').textContent = (wp.idleBrightness || 1.0).toFixed(1);
        // 按模式三套：激活亮度 + 平滑（读 modeSettings，旧配置回退到全局值）
        const modeSettings = wp.modeSettings || {};
        ['fullscreen', 'windowed', 'pet'].forEach((m) => {
            const s = modeSettings[m] || {};
            const brightness = s.brightness !== undefined ? s.brightness : (wp.ttsActiveBrightness || 1.5);
            const smooth = s.smooth !== undefined ? s.smooth : (wp.brightnessSmooth || 0.1);
            document.getElementById(`wp-active-brightness-${m}`).value = brightness;
            document.getElementById(`wp-active-val-${m}`).textContent = brightness.toFixed(1);
            document.getElementById(`wp-brightness-smooth-${m}`).value = smooth;
            document.getElementById(`wp-smooth-val-${m}`).textContent = smooth.toFixed(2);
        });
        document.getElementById('wp-blend-mode').value = wp.blendMode || 'normal';
        document.getElementById('wp-effects-enabled').checked = wp.effectsEnabled !== false;
        // 叠加态
        document.getElementById('wp-opacity').value = wp.opacity !== undefined ? wp.opacity : 1.0;
        document.getElementById('wp-opacity-val').textContent = (wp.opacity !== undefined ? wp.opacity : 1.0).toFixed(2);
        document.getElementById('wp-blur').value = wp.blur !== undefined ? wp.blur : 0;
        document.getElementById('wp-blur-val').textContent = (wp.blur !== undefined ? wp.blur : 0).toFixed(1);
        document.getElementById('wp-saturate').value = wp.saturate !== undefined ? wp.saturate : 1.0;
        document.getElementById('wp-saturate-val').textContent = (wp.saturate !== undefined ? wp.saturate : 1.0).toFixed(2);
        document.getElementById('wp-contrast').value = wp.contrast !== undefined ? wp.contrast : 1.0;
        document.getElementById('wp-contrast-val').textContent = (wp.contrast !== undefined ? wp.contrast : 1.0).toFixed(2);

        // 实时预览图片源
        const previewImg = document.getElementById('wallpaper-preview-img');
        if (previewImg) {
            previewImg.src = wp.imagePath ? 'file:///' + String(wp.imagePath).replace(/\\/g, '/') : '';
        }
        this.applyWallpaperPreview(false);
    }

    collectWallpaperValues() {
        const modeSettings = {};
        ['fullscreen', 'windowed', 'pet'].forEach((m) => {
            modeSettings[m] = {
                brightness: parseFloat(document.getElementById(`wp-active-brightness-${m}`).value),
                smooth: parseFloat(document.getElementById(`wp-brightness-smooth-${m}`).value)
            };
        });
        return {
            wallpaper: {
                imagePath: document.getElementById('wallpaper-image-path').value,
                idleBrightness: parseFloat(document.getElementById('wp-idle-brightness').value),
                ttsActiveBrightness: modeSettings.fullscreen.brightness,
                brightnessSmooth: modeSettings.fullscreen.smooth,
                modeSettings,
                blendMode: document.getElementById('wp-blend-mode').value,
                effectsEnabled: document.getElementById('wp-effects-enabled').checked,
                opacity: parseFloat(document.getElementById('wp-opacity').value),
                blur: parseFloat(document.getElementById('wp-blur').value),
                saturate: parseFloat(document.getElementById('wp-saturate').value),
                hueRotate: 0,
                contrast: parseFloat(document.getElementById('wp-contrast').value)
            }
        };
    }

    // ============================================================
    // 小屏 / 字幕设置页
    // ============================================================

    setupDisplayPage() {
        // 字号滑块：实时更新数值与预览
        const sizeSlider = document.getElementById('subtitle-size');
        sizeSlider.addEventListener('input', () => {
            document.getElementById('subtitle-size-val').textContent = sizeSlider.value;
            this.applySubtitlePreviewStyle();
            if (this._renderSubtitleStage) this._renderSubtitleStage();
        });

        // 行距滑块
        const lineHeightSlider = document.getElementById('subtitle-lineheight');
        lineHeightSlider.addEventListener('input', () => {
            document.getElementById('subtitle-lineheight-val').textContent = lineHeightSlider.value;
            this.applySubtitlePreviewStyle();
        });

        // 字号下限滑块
        const minSizeSlider = document.getElementById('subtitle-minsize');
        minSizeSlider.addEventListener('input', () => {
            document.getElementById('subtitle-minsize-val').textContent = minSizeSlider.value;
        });

        // 字幕位置/大小可视化调节（模拟屏幕：拖动移动、滚轮缩放）
        this.setupSubtitleStage();

        // 终端形象「特定文件」双层：仅可视化预览 + 试听亮度（图1 底层机身 / 图2 上层屏幕角色）
        document.getElementById('btn-pet-brightness-test').addEventListener('click', () => {
            this.testPetBrightness();
        });

        // 上传本地字体：复制到 resources/fonts 并立即在预览区加载
        document.getElementById('btn-font-upload').addEventListener('click', async () => {
            try {
                const res = await window.settingsAPI.uploadFont();
                if (!res || res.canceled) return;
                if (res.success) {
                    document.getElementById('subtitle-font-path').value = res.path;
                    document.getElementById('subtitle-font-name').value = res.fileName;
                    await this.loadPreviewFont(res.dataUrl);
                    this.showToast('字体已上传，保存后全屏字幕生效', 'success');
                } else {
                    this.showToast(`字体上传失败: ${res.error}`, 'error');
                }
            } catch (e) {
                this.showToast(`字体上传失败: ${e.message}`, 'error');
            }
        });

        // 恢复默认字体
        document.getElementById('btn-font-clear').addEventListener('click', () => {
            document.getElementById('subtitle-font-path').value = '';
            document.getElementById('subtitle-font-name').value = '';
            this.applySubtitlePreviewStyle();
        });
    }

    /** 在预览区注册并应用自定义字体（dataURL 直接喂给 FontFace） */
    async loadPreviewFont(dataUrl) {
        if (!dataUrl) return;
        try {
            // 重复注册同名字体前先移除旧的（document.fonts 无直接 delete API，
            // 重复 add 同名同源会被浏览器安全忽略，故用唯一 family 并同步保存别名）
            const family = 'CustomSubtitleFont';
            const fontFace = new FontFace(family, `url(${dataUrl})`);
            await fontFace.load();
            document.fonts.add(fontFace);
        } catch (e) {
            console.warn('[Settings] 预览字体加载失败:', e.message);
            this.showToast('字体文件无法解析，请换一个字体文件', 'error');
            return;
        }
        this.applySubtitlePreviewStyle();
    }

    /**
     * 字幕位置/大小可视化调节：一块 16:9 模拟屏幕，
     * 按住字幕条拖动 = 移动位置（写入 posX/posY 百分比），
     * 在屏幕上滚动鼠标滚轮 = 缩放字号（同步到字号滑块）。
     */
    setupSubtitleStage() {
        const stage = document.getElementById('subtitle-stage');
        if (!stage) return;
        const chip = document.getElementById('subtitle-stage-chip');
        const xInput = document.getElementById('subtitle-pos-x');
        const yInput = document.getElementById('subtitle-pos-y');
        const xVal = document.getElementById('subtitle-pos-x-val');
        const yVal = document.getElementById('subtitle-pos-y-val');
        const sizeSlider = document.getElementById('subtitle-size');

        // 预览字号 = 配置字号 ×（模拟屏宽 / 虚拟 1280px 屏幕宽），比例随窗口大小自适应
        const render = () => {
            const x = parseFloat(xInput.value);
            const y = parseFloat(yInput.value);
            chip.style.left = (isFinite(x) ? x : 50) + '%';
            // 底部锚定：与全屏字幕一致，字幕底部位于 posY 处向上生长
            chip.style.bottom = (100 - (isFinite(y) ? y : 93)) + '%';
            chip.style.top = 'auto';
            xVal.textContent = Math.round(isFinite(x) ? x : 50);
            yVal.textContent = Math.round(isFinite(y) ? y : 93);
            const size = parseInt(sizeSlider.value, 10) || 34;
            chip.style.fontSize = Math.max(10, Math.round(size * stage.clientWidth / 1280)) + 'px';
            // 字体跟随表单（已上传自定义字体时预览也用同一字体）
            const hasFont = !!document.getElementById('subtitle-font-path').value;
            chip.style.fontFamily = hasFont
                ? "'CustomSubtitleFont', 'Microsoft YaHei', sans-serif"
                : "'Microsoft YaHei', 'PingFang SC', sans-serif";
        };
        this._renderSubtitleStage = render;

        // 拖动：按下后跟随鼠标，换算成百分比位置（留 2% 边距防止贴边看不清）
        let dragging = false;
        const moveTo = (e) => {
            if (!dragging) return;
            const rect = stage.getBoundingClientRect();
            const x = Math.min(98, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100));
            const y = Math.min(98, Math.max(2, ((e.clientY - rect.top) / rect.height) * 100));
            xInput.value = x.toFixed(1);
            yInput.value = y.toFixed(1);
            render();
        };
        stage.addEventListener('mousedown', (e) => {
            e.preventDefault();
            dragging = true;
            stage.classList.add('dragging');
            moveTo(e); // 点哪放哪，单击也能直接定位
        });
        window.addEventListener('mousemove', moveTo);
        window.addEventListener('mouseup', () => {
            dragging = false;
            stage.classList.remove('dragging');
        });

        // 滚轮缩放字号（preventDefault 阻止页面滚动）
        stage.addEventListener('wheel', (e) => {
            e.preventDefault();
            let size = parseInt(sizeSlider.value, 10) || 34;
            size = Math.min(96, Math.max(16, size + (e.deltaY < 0 ? 2 : -2)));
            sizeSlider.value = size;
            document.getElementById('subtitle-size-val').textContent = size;
            this.applySubtitlePreviewStyle();
            render();
        }, { passive: false });

        // 重置到默认（底部居中）
        document.getElementById('btn-subtitle-pos-reset').addEventListener('click', () => {
            xInput.value = '50';
            yInput.value = '93';
            render();
        });

        window.addEventListener('resize', render);
        render();
    }

    /** 按当前表单状态刷新预览样式 */
    applySubtitlePreviewStyle() {
        const preview = document.getElementById('subtitle-preview');
        const size = parseInt(document.getElementById('subtitle-size').value, 10) || 34;
        const hasFont = !!document.getElementById('subtitle-font-path').value;
        preview.style.fontSize = Math.round(size * 0.62) + 'px';
        const lineHeight = parseFloat(document.getElementById('subtitle-lineheight')?.value) || 1.3;
        preview.style.lineHeight = String(lineHeight);
        preview.style.fontFamily = hasFont
            ? "'CustomSubtitleFont', 'Microsoft YaHei', sans-serif"
            : "'Microsoft YaHei', 'PingFang SC', sans-serif";
        // 字体/字号变化时同步刷新可视化调节屏
        if (this._renderSubtitleStage) this._renderSubtitleStage();
    }

    /** 终端双层形象预览：图2 叠在图1 上（路径来自配置，主进程已解析内置默认文件） */
    applyPetPreview() {
        const wp = this.config?.wallpaper || {};
        const base = wp.petBaseImagePath || '';
        const layer = wp.petLayerImagePath || '';
        const baseImg = document.getElementById('pet-preview-base');
        const layerImg = document.getElementById('pet-preview-layer');
        if (base) {
            baseImg.src = 'file:///' + base.replace(/\\/g, '/');
        } else {
            baseImg.removeAttribute('src');
        }
        if (layer) {
            layerImg.src = 'file:///' + layer.replace(/\\/g, '/');
        } else {
            layerImg.removeAttribute('src');
        }
    }

    /** 试听亮度：模拟 TTS 音频能量驱动图2 亮度变化 */
    testPetBrightness() {
        const layerImg = document.getElementById('pet-preview-layer');
        const btn = document.getElementById('btn-pet-brightness-test');
        if (!layerImg || !btn) return;
        if (this._petBrightnessTimer) {
            clearInterval(this._petBrightnessTimer);
            this._petBrightnessTimer = null;
            layerImg.style.filter = '';
            return;
        }
        btn.textContent = '停止试听';
        this._petBrightnessTimer = setInterval(() => {
            const pulse = 1.0 + Math.abs(Math.sin(Date.now() / 180)) * 0.7;
            layerImg.style.filter = `brightness(${pulse.toFixed(2)})`;
        }, 50);
        // 5 秒后自动停止
        setTimeout(() => {
            if (this._petBrightnessTimer) {
                clearInterval(this._petBrightnessTimer);
                this._petBrightnessTimer = null;
                layerImg.style.filter = '';
                btn.textContent = '试听亮度';
            }
        }, 5000);
    }

    loadDisplayValues() {
        const wp = this.config.wallpaper || {};
        const exitMode = wp.exitMode === 'pet' ? 'pet' : 'windowed';
        const radio = document.querySelector(`input[name="exit-mode"][value="${exitMode}"]`);
        if (radio) radio.checked = true;
        this.applyPetPreview();

        const sub = this.config.ui?.subtitle || {};
        document.getElementById('subtitle-enabled').checked = sub.enabled !== false;
        document.getElementById('subtitle-font-path').value = sub.fontPath || '';
        document.getElementById('subtitle-font-name').value = sub.fontPath
            ? sub.fontPath.split(/[\\/]/).pop()
            : '';
        const fontSize = parseInt(sub.fontSize, 10) || 34;
        document.getElementById('subtitle-size').value = fontSize;
        document.getElementById('subtitle-size-val').textContent = fontSize;
        const lineHeight = parseFloat(sub.lineHeight);
        document.getElementById('subtitle-lineheight').value = isFinite(lineHeight) ? lineHeight : 1.3;
        document.getElementById('subtitle-lineheight-val').textContent = isFinite(lineHeight) ? lineHeight : 1.3;
        const minFontSize = parseInt(sub.minFontSize, 10) || 16;
        document.getElementById('subtitle-minsize').value = minFontSize;
        document.getElementById('subtitle-minsize-val').textContent = minFontSize;
        // 字幕位置（百分比；默认底部居中 50/93）
        const posX = Number(sub.posX);
        const posY = Number(sub.posY);
        document.getElementById('subtitle-pos-x').value = isFinite(posX) ? posX : 50;
        document.getElementById('subtitle-pos-y').value = isFinite(posY) ? posY : 93;
        this.applySubtitlePreviewStyle();

        // 已保存字体：读取二进制渲染预览
        if (sub.fontPath && window.settingsAPI.getFontBuffer) {
            window.settingsAPI.getFontBuffer(sub.fontPath).then((res) => {
                if (res && res.success) this.loadPreviewFont(res.dataUrl);
            }).catch(() => { /* 预览失败不影响使用 */ });
        }
    }

    collectDisplayValues() {
        const hasFont = !!document.getElementById('subtitle-font-path').value;
        return {
            wallpaper: {
                exitMode: document.querySelector('input[name="exit-mode"]:checked')?.value || 'windowed'
            },
            ui: {
                subtitle: {
                    enabled: document.getElementById('subtitle-enabled').checked,
                    fontPath: hasFont ? document.getElementById('subtitle-font-path').value : '',
                    fontFamily: hasFont ? 'CustomSubtitleFont' : '',
                    fontSize: parseInt(document.getElementById('subtitle-size').value, 10) || 34,
                    lineHeight: parseFloat(document.getElementById('subtitle-lineheight').value) || 1.3,
                    minFontSize: parseInt(document.getElementById('subtitle-minsize').value, 10) || 16,
                    // 字幕位置（屏幕百分比，可视化调节屏拖动得到）
                    posX: parseFloat(document.getElementById('subtitle-pos-x').value) || 50,
                    posY: parseFloat(document.getElementById('subtitle-pos-y').value) || 93
                }
            }
        };
    }

    // ============================================================
    // AI 服务页（ASR / TTS / LLM / BERT 本地服务管理）
    // ============================================================

    setupServicesPage() {
        this.serviceStates = {};   // key -> 最新状态
        this.renderServiceCards([]);

        // 全部停止：停止 AI 服务 + 关闭正在运行的壁纸/终端
        document.getElementById('btn-stop-all-services').addEventListener('click', async () => {
            await window.settingsAPI.stopService('all');
            const hadWallpaper = this.wallpaperRunning;
            if (hadWallpaper) {
                window.settingsAPI.stopWallpaper();
            }
            this.showToast(hadWallpaper ? '已停止全部 AI 服务并关闭壁纸' : '已停止全部 AI 服务', 'info');
        });

        // 完整功能一键启动（服务 + 壁纸），与侧边栏「启动壁纸」同流程
        document.getElementById('btn-start-wallpaper-full').addEventListener('click', () => {
            this.ensureServicesThenStartWallpaper();
        });

        // 主进程广播：单个服务状态变化
        window.settingsAPI.onServicesStateChanged((state) => {
            this.updateServiceCard(state);
        });

        // 主进程广播：服务日志
        window.settingsAPI.onServiceLog(({ service, line }) => {
            this.appendServiceLog(service, line);
        });

        // 轮询刷新（兜底 + 刷新运行时长）
        this.servicesPollTimer = setInterval(async () => {
            const res = await window.settingsAPI.getServicesStatus();
            if (res.success) {
                Object.values(res.services).forEach(s => this.updateServiceCard(s));
            }
        }, 3000);

        // 首次拉取
        window.settingsAPI.getServicesStatus().then(res => {
            if (res.success) Object.values(res.services).forEach(s => this.updateServiceCard(s));
        });

        // 检查本地 AI 服务包是否完整，缺失时显示提示条
        this.checkAIServicesBanner();

        // AI 服务目录：显示当前路径 + 选择/打开按钮
        this.refreshAIServicesDir();
        document.getElementById('btn-select-ai-dir').addEventListener('click', async () => {
            const r = await window.settingsAPI.selectAIServicesDir();
            if (r && r.success) {
                this.refreshAIServicesDir();
                this.checkAIServicesBanner();
            }
        });
        document.getElementById('btn-open-ai-dir').addEventListener('click', () => {
            window.settingsAPI.openAIServicesDir();
        });
    }

    async checkAIServicesBanner() {
        const banner = document.getElementById('ai-services-banner');
        if (!banner) return;
        let res;
        try {
            res = await window.settingsAPI.checkAIServices();
        } catch (e) {
            return;
        }
        if (!res || !res.success || res.installed) {
            banner.hidden = true;
            return;
        }
        banner.hidden = false;
        banner.innerHTML = `
            <div class="ai-services-banner-title">⚠ 未检测到完整的本地 AI 服务包</div>
            <div class="ai-services-banner-body">
                语音识别 / 语音合成 / 心情分类依赖本地 AI 服务包（完整版约 25GB / 轻量版约 18GB）。
                请下载对应分卷压缩包并解压，然后点击下方「选择 AI 服务目录」指向解压出的 <b>ai-services</b> 文件夹，然后重启应用。
            </div>
            <div class="ai-services-banner-missing">缺失组件：${res.missing.join('、')}</div>
            <div class="ai-services-banner-actions">
                <button id="btn-select-ai-services-dir" class="btn-primary btn-sm">选择 AI 服务目录</button>
                <button id="btn-open-ai-services-dir" class="btn-secondary btn-sm">打开当前目录</button>
            </div>
        `;
        document.getElementById('btn-select-ai-services-dir').addEventListener('click', async () => {
            const r = await window.settingsAPI.selectAIServicesDir();
            if (r && r.success) {
                this.refreshAIServicesDir();
                this.checkAIServicesBanner();
            }
        });
        document.getElementById('btn-open-ai-services-dir').addEventListener('click', () => {
            window.settingsAPI.openAIServicesDir();
        });
    }

    async refreshAIServicesDir() {
        const pathEl = document.getElementById('ai-services-dir-path');
        if (!pathEl) return;
        let dir = '';
        try {
            const res = await window.settingsAPI.checkAIServices();
            if (res && res.success) dir = res.dir || '';
        } catch (e) { /* 忽略 */ }
        pathEl.textContent = dir || '默认 %APPDATA%\\tokusatsu-unite\\ai-services';
        pathEl.title = dir || '';
    }

    renderServiceCards(services) {
        const grid = document.getElementById('services-grid');
        if (!grid) return;
        // 与主进程 service-manager SERVICE_DEFS 一致的静态骨架
        // LLM 为「配置型」卡片：不随本地进程启动，而是指向本地/云端 OpenAI 兼容接口
        const meta = [
            { key: 'asr',  icon: '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="#45e6ff" stroke-width="1.6"><path d="M4 18 L9 9 L13 14 L20 5"></path><path d="M15 5 H20 V10"></path></svg>', name: '语音识别 ASR',  desc: 'FunASR SenseVoiceSmall · 端口 1000' },
            { key: 'tts',  icon: '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="#45e6ff" stroke-width="1.6"><path d="M4 10 V14 M8 7 V17 M12 4 V20 M16 7 V17 M20 10 V14"></path></svg>', name: '语音合成 TTS',  desc: 'IndexTTS 2.5 · 端口 9005' },
            { key: 'llm',  type: 'config', icon: '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="#45e6ff" stroke-width="1.6"><rect x="6" y="6" width="12" height="12" rx="1.5"></rect><path d="M9 10 H15 M9 14 H13"></path><path d="M9 2 V6 M15 2 V6 M9 18 V22 M15 18 V22"></path></svg>', name: '大语言模型 LLM', desc: '本地/云端切换 · OpenAI 兼容接口' },
            { key: 'bert', icon: '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="#45e6ff" stroke-width="1.6"><path d="M4 6 H20 M4 12 H14 M4 18 H17"></path><circle cx="19" cy="12" r="2"></circle></svg>', name: '文本分类 BERT', desc: 'BERT 分类器 · 端口 6007' }
        ];
        grid.innerHTML = meta.map(m => {
            if (m.type === 'config') {
                return `
            <div class="service-card" data-service="${m.key}">
                <div class="service-card-header">
                    <span class="service-icon">${m.icon}</span>
                    <div class="service-title">
                        <h3>${m.name}</h3>
                        <span class="service-desc">${m.desc}</span>
                    </div>
                    <span class="service-badge stopped" data-role="badge">未配置</span>
                </div>
                <div class="service-meta" data-role="meta"></div>
                <div class="service-actions">
                    <button class="btn-primary btn-sm" data-role="configure">去配置</button>
                </div>
            </div>`;
            }
            return `
            <div class="service-card" data-service="${m.key}">
                <div class="service-card-header">
                    <span class="service-icon">${m.icon}</span>
                    <div class="service-title">
                        <h3>${m.name}</h3>
                        <span class="service-desc">${m.desc}</span>
                    </div>
                    <span class="service-badge stopped" data-role="badge">已停止</span>
                </div>
                <div class="service-meta" data-role="meta"></div>
                <div class="service-log" data-role="log"></div>
                <div class="service-actions">
                    <button class="btn-primary btn-sm" data-role="start">启动</button>
                    <button class="btn-secondary btn-sm" data-role="stop">停止</button>
                </div>
            </div>`;
        }).join('');

        // 每张卡片的按钮：LLM 卡片跳配置页，其余绑定启动/停止
        grid.querySelectorAll('.service-card').forEach(card => {
            const key = card.dataset.service;
            if (key === 'llm') {
                card.querySelector('[data-role="configure"]').addEventListener('click', () => {
                    document.querySelector('.nav-item[data-page="llm-config"]')?.click();
                });
                return;
            }
            card.querySelector('[data-role="start"]').addEventListener('click', async () => {
                this.showToast(`正在启动 ${key.toUpperCase()} 服务...`, 'info');
                await window.settingsAPI.startService(key);
            });
            card.querySelector('[data-role="stop"]').addEventListener('click', async () => {
                await window.settingsAPI.stopService(key);
            });
        });

        // 配置型 LLM 卡片：用当前配置填充状态
        this.updateLLMServiceCard();
    }

    /** LLM 卡片是「配置型」卡片：按当前 llm.active + api_url 显示连接状态，而非进程状态 */
    updateLLMServiceCard() {
        const card = document.querySelector('.service-card[data-service="llm"]');
        if (!card) return;
        const badge = card.querySelector('[data-role="badge"]');
        const meta = card.querySelector('[data-role="meta"]');
        const llm = this.config?.llm || {};
        const active = llm.active || 'local';
        const conf = active === 'cloud' ? (llm.cloud || {}) : (llm.local || {});
        const url = (conf.api_url || '').trim();
        const configured = !!url;

        badge.textContent = configured ? '已配置' : '未配置';
        badge.className = `service-badge ${configured ? 'running' : 'stopped'}`;

        const mode = active === 'cloud' ? '云端' : '本地';
        meta.textContent = configured
            ? `${mode} · ${url}${conf.model ? ' · ' + conf.model : ''}`
            : `${mode} · 未填写 API 地址，点击「去配置」接入你自己的本地 / 云端 LLM`;
    }

    updateServiceCard(state) {
        if (!state || !state.key) return;
        this.serviceStates[state.key] = state;
        const card = document.querySelector(`.service-card[data-service="${state.key}"]`);
        if (!card) return;

        const badge = card.querySelector('[data-role="badge"]');
        const meta = card.querySelector('[data-role="meta"]');
        const statusMap = {
            stopped:  ['已停止', 'stopped'],
            starting: ['启动中...', 'starting'],
            running:  ['运行中', 'running'],
            error:    ['异常退出', 'error']
        };
        const [text, cls] = statusMap[state.status] || statusMap.stopped;
        badge.textContent = text;
        badge.className = `service-badge ${cls}`;

        // 元信息：PID / 运行时长
        let metaText = `端口 ${state.port}`;
        if (state.status === 'running' && state.startedAt) {
            const sec = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
            const mm = Math.floor(sec / 60), ss = sec % 60;
            metaText += ` · 已运行 ${mm}分${ss.toString().padStart(2, '0')}秒`;
        }
        if (state.pid) metaText += ` · PID ${state.pid}`;
        meta.textContent = metaText;

        // 按钮可用性
        card.querySelector('[data-role="start"]').disabled = state.status === 'running' || state.status === 'starting';
        card.querySelector('[data-role="stop"]').disabled = state.status === 'stopped';

        // 刷新日志显示
        const logEl = card.querySelector('[data-role="log"]');
        logEl.innerHTML = (state.log || []).map(l => `<div class="log-line">${this.escapeHtml(l)}</div>`).join('');
        logEl.scrollTop = logEl.scrollHeight;
    }

    appendServiceLog(service, line) {
        const s = this.serviceStates[service];
        if (!s) return;
        s.log = s.log || [];
        s.log.push(line);
        if (s.log.length > 8) s.log.shift();
        this.updateServiceCard(s);
    }

    escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // ============================================================
    // 壁纸启动控制（侧边栏底部）
    // ============================================================

    setupWallpaperLauncher() {
        const btn = document.getElementById('btn-start-wallpaper');
        btn.addEventListener('click', async () => {
            if (this.wallpaperRunning || this.wallpaperPhase !== 'idle') {
                window.settingsAPI.stopWallpaper();
            } else {
                await this.ensureServicesThenStartWallpaper();
            }
        });

        // 监听壁纸运行状态广播
        window.settingsAPI.onWallpaperStateChanged((state) => {
            this.setWallpaperState(state);
        });

        // 初始状态查询
        window.settingsAPI.getWallpaperState();
    }

    async ensureServicesThenStartWallpaper() {
        if (this.wallpaperRunning || this.wallpaperPhase !== 'idle' || this.savingWallpaperConfig) return;
        this.savingWallpaperConfig = true;
        try {
            if (await this.saveAll()) window.settingsAPI.startWallpaper();
        } finally {
            this.savingWallpaperConfig = false;
        }
    }

    setWallpaperState({ running, phase, error }) {
        this.wallpaperRunning = running;
        this.wallpaperPhase = phase;
        const starting = phase !== 'idle';
        const dot = document.getElementById('status-dot');
        const text = document.getElementById('status-text');
        const btn = document.getElementById('btn-start-wallpaper');
        if (!dot || !text || !btn) return;

        dot.classList.toggle('running', running);
        const status = { preparing: '等待 AI 服务就绪', transition: '正在进入壁纸' };
        text.textContent = status[phase] || (running ? '壁纸运行中' : '壁纸未运行');
        btn.textContent = starting ? '取消启动' : running ? '关闭壁纸' : '启动壁纸';
        btn.classList.toggle('running', running);
        document.getElementById('btn-start-wallpaper-full').disabled = running || starting;
        if (error) this.showToast(error, 'error');
    }

    // ============================================================
    // 壁纸库（wallpapers 文件夹）
    // ============================================================

    setupWallpaperLibrary() {
        // 上传壁纸：选择图片 → 复制到 wallpapers → 自动使用
        document.getElementById('btn-upload-wallpaper').addEventListener('click', async () => {
            const result = await window.settingsAPI.selectWallpaperImage();
            if (result.success && result.path) {
                await this.loadWallpaperList();
                this.useWallpaper(result.path);
            }
        });

        // 打开壁纸文件夹（资源管理器，用户可直接放入图片）
        document.getElementById('btn-open-wallpaper-folder').addEventListener('click', async () => {
            await window.settingsAPI.openWallpaperFolder();
            this.showToast('已打开壁纸文件夹', 'info');
        });
    }

    async loadWallpaperList() {
        const list = document.getElementById('wallpaper-list');
        const result = await window.settingsAPI.listWallpapers();
        list.innerHTML = '';

        if (!result.success || !result.images || result.images.length === 0) {
            list.innerHTML = '<div class="wp-empty">壁纸库为空 — 点击「上传壁纸」或直接把图片放入 wallpapers 文件夹</div>';
            return;
        }

        const currentPath = this.config?.wallpaper?.imagePath || '';
        result.images.forEach(img => {
            const isDefault = img.name === 'x.png';
            const item = document.createElement('div');
            item.className = 'wallpaper-item';
            if (img.path === currentPath) {
                item.classList.add('active');
            }

            const thumb = document.createElement('img');
            thumb.src = 'file:///' + img.path.replace(/\\/g, '/');
            thumb.onerror = () => { thumb.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='; };

            const name = document.createElement('span');
            name.className = 'wp-name';
            name.textContent = img.name;
            name.title = img.path;

            item.appendChild(thumb);
            item.appendChild(name);

            if (img.path === currentPath) {
                const badge = document.createElement('span');
                badge.className = 'wp-badge';
                badge.textContent = '使用中';
                item.appendChild(badge);
            } else {
                const useBtn = document.createElement('button');
                useBtn.className = 'wp-use-btn';
                useBtn.textContent = '使用';
                useBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.useWallpaper(img.path);
                });
                item.appendChild(useBtn);
            }

            // 内置默认壁纸（x.png）：右下角「默认」标记，不可删除
            if (isDefault) {
                const def = document.createElement('span');
                def.className = 'wp-default-badge';
                def.textContent = '默认';
                item.appendChild(def);
            } else {
                // 非默认壁纸：右下角删除按钮
                const delBtn = document.createElement('button');
                delBtn.className = 'wp-del-btn';
                delBtn.textContent = '删除';
                delBtn.title = '删除壁纸';
                delBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const r = await window.settingsAPI.deleteWallpaper(img.path);
                    if (r && r.success) {
                        this.showToast('已删除壁纸: ' + img.name, 'info');
                        if (img.path === currentPath) {
                            // 删的是当前壁纸：自动切回内置默认壁纸 x.png
                            const defaultPath = img.path.replace(/[\\/][^\\/]*$/, '\\x.png');
                            this.useWallpaper(defaultPath);
                        } else {
                            await this.loadWallpaperList();
                        }
                    } else {
                        this.showToast((r && r.error) || '删除失败', 'error');
                    }
                });
                item.appendChild(delBtn);
            }

            // 点击缩略图 = 使用该壁纸
            item.addEventListener('click', () => {
                if (img.path !== currentPath) this.useWallpaper(img.path);
            });

            list.appendChild(item);
        });
    }

    useWallpaper(imagePath) {
        // 更新配置内存态
        if (!this.config.wallpaper) this.config.wallpaper = {};
        this.config.wallpaper.imagePath = imagePath;

        // 更新表单显示
        document.getElementById('wallpaper-image-path').value = imagePath;

        // 立即通知壁纸窗口切换 + 持久化
        window.settingsAPI.changeWallpaperImage(imagePath);
        this.sendWallpaperPreview();
        this.saveAll();
        this.loadWallpaperList();
        this.showToast('壁纸已切换', 'success');
    }

    // ============================================================
    // 台词动画页
    // ============================================================

    /**
     * 渲染「触发台词」逐项编辑列表：每一项是一个输入框 + 删除按钮。
     * 台词以数组形式逐项保存，不再用「、」等分隔符拆分，从而允许台词本身含「、」等符号
     * （例如日语台词「エックス、ユナイトだ！」）。
     * @param {HTMLElement} container 容器元素
     * @param {string[]} keywords 台词数组（原地编辑）
     * @param {Function} onChange 增删改时的回调（用于写回配置 + 刷新列表）
     */
    renderKeywordList(container, keywords, onChange) {
        if (!container) return;
        container.innerHTML = '';
        const list = keywords || [];

        list.forEach((kw, i) => {
            const item = document.createElement('div');
            item.className = 'keyword-item';

            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'keyword-input';
            input.value = kw || '';
            input.placeholder = '输入台词（可含「、」等符号）';
            input.addEventListener('input', () => {
                list[i] = input.value;
                if (onChange) onChange();
            });

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn-danger btn-sm keyword-del';
            del.textContent = '✕';
            del.title = '删除此项';
            del.addEventListener('click', () => {
                list.splice(i, 1);
                if (!list.length) list.push(''); // 至少保留一项，避免空列表
                this.renderKeywordList(container, list, onChange);
                if (onChange) onChange();
            });

            item.appendChild(input);
            item.appendChild(del);
            container.appendChild(item);
        });

        if (!list.length) {
            list.push('');
            this.renderKeywordList(container, list, onChange);
        }
    }

    // ============================================================
    // 变身页（变身台本 + 音效库）
    // ============================================================

    setupMorphsPage() {
        // 添加变身
        document.getElementById('btn-add-morph').addEventListener('click', () => {
            const newMorph = {
                id: 'morph-' + Date.now(),
                name: '新变身',
                keywords: ['新台词'],
                sound: '',
                color: '#00FFFF',
                colorFlow: false,  // RGB 彩色变幻（循环流动所有颜色，优先于固定色）
                animation: '',     // 变身动画（视频文件名，空 = 无）
                effect: 'flash',   // 视效（flash/shake/glow/pulse，空 = 无）
                enabled: true
            };
            if (!this.config.character) this.config.character = {};
            if (!this.config.character.morphs) this.config.character.morphs = [];
            this.config.character.morphs.push(newMorph);
            this.renderMorphList();
            this.selectMorph(this.config.character.morphs.length - 1);
        });

        // 添加触发台词项
        document.getElementById('btn-add-morph-keyword').addEventListener('click', () => {
            this._morphKeywords = this._morphKeywords || [''];
            this._morphKeywords.push('');
            this.renderKeywordList(document.getElementById('morph-keywords'), this._morphKeywords, () => this.updateSelectedMorph());
            this.updateSelectedMorph();
        });

        // 编辑实时更新
        ['morph-name', 'morph-sound', 'morph-color',
         'morph-animation', 'morph-effect', 'morph-enabled', 'morph-color-flow'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.updateSelectedMorph());
        });
        document.getElementById('morph-enabled').addEventListener('change', () => this.updateSelectedMorph());
        document.getElementById('morph-color-flow').addEventListener('change', () => this.updateSelectedMorph());

        // 预览（临时变色 + 动画 + 音效下发到壁纸窗口）
        document.getElementById('btn-preview-morph').addEventListener('click', () => {
            if (this.selectedMorphIndex < 0) return;
            const morph = this.config.character.morphs[this.selectedMorphIndex];
            window.settingsAPI.triggerMorph(morph);
            this.showToast('变身预览已发送到壁纸窗口', 'info');
        });

        // 删除
        document.getElementById('btn-delete-morph').addEventListener('click', () => {
            if (this.selectedMorphIndex < 0) return;
            this.config.character.morphs.splice(this.selectedMorphIndex, 1);
            this.selectedMorphIndex = -1;
            this.renderMorphList();
            this.clearMorphEditForm();
            this.showToast('已删除变身', 'info');
        });

        // 音效库：上传 / 列表 / 试听 / 删除
        document.getElementById('btn-morph-sound-upload').addEventListener('click', async () => {
            const result = await window.settingsAPI.openFileDialog({
                title: '选择变身音效',
                filters: [{ name: '音频文件', extensions: ['wav', 'mp3', 'ogg', 'flac', 'm4a'] }]
            });
            if (result && result.success && result.filePath) {
                const up = await window.settingsAPI.uploadMorphSound(result.filePath);
                if (up && up.success) {
                    this.showToast('音效已上传: ' + up.name, 'success');
                    await this.refreshMorphSounds();
                } else {
                    this.showToast((up && up.error) || '上传失败', 'error');
                }
            }
        });

        // 变身动画视频库：上传 / 列表 / 删除
        document.getElementById('btn-morph-video-upload').addEventListener('click', async () => {
            const result = await window.settingsAPI.openFileDialog({
                title: '选择变身动画视频',
                filters: [{ name: '视频文件', extensions: ['mp4', 'webm', 'mov', 'mkv'] }]
            });
            if (result && result.success && result.filePath) {
                const up = await window.settingsAPI.uploadMorphVideo(result.filePath);
                if (up && up.success) {
                    this.showToast('视频已上传: ' + up.name, 'success');
                    await this.refreshMorphVideos();
                } else {
                    this.showToast((up && up.error) || '上传失败', 'error');
                }
            }
        });

        // 恢复默认：音效库 + 视频库 + 变身台本
        document.getElementById('btn-restore-morph-defaults').addEventListener('click', async () => {
            const r = await window.settingsAPI.restoreMorphDefaults();
            if (r && r.success) {
                if (!this.config.character) this.config.character = {};
                this.config.character.morphs = r.morphs || [];
                this.selectedMorphIndex = -1;
                this.clearMorphEditForm();
                this.renderMorphList();
                await this.refreshMorphSounds();
                await this.refreshMorphVideos();
                this.saveAll();
                this.showToast('已恢复默认变身台本、音效与动画', 'success');
            } else {
                this.showToast((r && r.error) || '恢复默认失败', 'error');
            }
        });

        this.refreshMorphSounds();
        this.refreshMorphVideos();
    }

    renderMorphList() {
        const list = document.getElementById('morph-list');
        list.innerHTML = '';
        const morphs = this.config.character?.morphs || [];

        morphs.forEach((morph, index) => {
            const item = document.createElement('div');
            item.className = 'anim-item';
            if (index === this.selectedMorphIndex) item.classList.add('selected');
            const kws = (morph.keywords || []).join(' · ');
            item.innerHTML = `
                <span class="anim-item-keyword">${this.escapeHtml(morph.name || '未命名')}</span>
                <span class="anim-item-type">${this.escapeHtml(kws) || '无台词'}${morph.enabled === false ? ' · 已停用' : ''}</span>
            `;
            item.addEventListener('click', () => this.selectMorph(index));
            list.appendChild(item);
        });
    }

    selectMorph(index) {
        this.selectedMorphIndex = index;
        const morphs = this.config.character?.morphs || [];
        if (index < 0 || index >= morphs.length) return;

        const morph = morphs[index];
        document.getElementById('morph-name').value = morph.name || '';
        this._morphKeywords = (morph.keywords || []).map(k => k);
        this.renderKeywordList(document.getElementById('morph-keywords'), this._morphKeywords, () => this.updateSelectedMorph());
        document.getElementById('morph-sound').value = morph.sound || '';
        document.getElementById('morph-color').value = morph.color || '#00FFFF';
        document.getElementById('morph-color-flow').checked = !!morph.colorFlow;
        document.getElementById('morph-animation').value = morph.animation || '';
        document.getElementById('morph-effect').value = morph.effect || 'flash';
        document.getElementById('morph-enabled').checked = morph.enabled !== false;

        this.renderMorphList();
    }

    updateSelectedMorph() {
        if (this.selectedMorphIndex < 0) return;
        const morphs = this.config.character?.morphs;
        if (!morphs || this.selectedMorphIndex >= morphs.length) return;

        // 触发台词：逐项读取（保留原样，不去空项以外的分隔符，因为台词本身可能含「、」）
        const keywords = (this._morphKeywords || []).map(s => (s || '').trim()).filter(Boolean);

        morphs[this.selectedMorphIndex] = {
            ...morphs[this.selectedMorphIndex],
            name: document.getElementById('morph-name').value,
            keywords,
            sound: document.getElementById('morph-sound').value,
            color: document.getElementById('morph-color').value,
            colorFlow: document.getElementById('morph-color-flow').checked,
            animation: document.getElementById('morph-animation').value,
            effect: document.getElementById('morph-effect').value,
            enabled: document.getElementById('morph-enabled').checked
        };
        this.renderMorphList();
    }

    clearMorphEditForm() {
        document.getElementById('morph-name').value = '';
        this._morphKeywords = [''];
        this.renderKeywordList(document.getElementById('morph-keywords'), this._morphKeywords, () => {});
        document.getElementById('morph-sound').value = '';
        document.getElementById('morph-color').value = '#00FFFF';
        document.getElementById('morph-color-flow').checked = false;
        document.getElementById('morph-animation').value = '';
        document.getElementById('morph-effect').value = 'flash';
        document.getElementById('morph-enabled').checked = true;
    }

    /** 刷新音效库下拉 + 列表（保持当前选中的音效） */
    async refreshMorphSounds() {
        const select = document.getElementById('morph-sound');
        const selected = select ? select.value : '';
        const res = await window.settingsAPI.listMorphSounds();
        const sounds = (res && res.sounds) || [];

        if (select) {
            const current = selected || (this.selectedMorphIndex >= 0
                ? this.config.character?.morphs?.[this.selectedMorphIndex]?.sound : '');
            select.innerHTML = '<option value="">（无音效）</option>' +
                sounds.map(s => `<option value="${this.escapeHtml(s)}">${this.escapeHtml(s)}</option>`).join('');
            select.value = current || '';
        }

        // 音效列表（试听 / 删除）
        const list = document.getElementById('morph-sound-list');
        if (list) {
            list.innerHTML = sounds.map(s => `
                <div class="list-item">
                    <span class="list-text">${this.escapeHtml(s)}</span>
                    <button class="btn-secondary btn-sm" data-play-sound="${this.escapeHtml(s)}">试听</button>
                    <button class="btn-danger btn-sm" data-del-sound="${this.escapeHtml(s)}">删除</button>
                </div>`).join('') || '<p class="hint">音效库为空，点击右上角上传音效</p>';

            list.querySelectorAll('[data-play-sound]').forEach(btn => {
                btn.addEventListener('click', () => this.playMorphSoundPreview(btn.dataset.playSound));
            });
            list.querySelectorAll('[data-del-sound]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const name = btn.dataset.delSound;
                    const r = await window.settingsAPI.deleteMorphSound(name);
                    if (r && r.success) {
                        this.showToast('已删除音效: ' + name, 'info');
                        // 若某个变身引用了被删音效，清空该引用
                        (this.config.character?.morphs || []).forEach(m => {
                            if (m.sound === name) m.sound = '';
                        });
                        await this.refreshMorphSounds();
                        this.renderMorphList();
                    } else {
                        this.showToast((r && r.error) || '删除失败', 'error');
                    }
                });
            });
        }
    }

    async playMorphSoundPreview(name) {
        if (!name) return;
        const res = await window.settingsAPI.playMorphSound(name);
        if (res && res.success && res.dataUrl) {
            this.playAudioDataUrl(res.dataUrl, name);
        } else {
            this.showToast((res && res.error) || '试听失败', 'error');
        }
    }

    /** 刷新变身动画视频库下拉 + 列表（保持当前选中的视频） */
    async refreshMorphVideos() {
        const select = document.getElementById('morph-animation');
        const selected = select ? select.value : '';
        const res = await window.settingsAPI.listMorphVideos();
        const videos = (res && res.videos) || [];

        if (select) {
            const current = selected || (this.selectedMorphIndex >= 0
                ? this.config.character?.morphs?.[this.selectedMorphIndex]?.animation : '');
            select.innerHTML = '<option value="">（无）</option>' +
                videos.map(v => `<option value="${this.escapeHtml(v)}">${this.escapeHtml(v)}</option>`).join('');
            select.value = current || '';
        }

        // 视频列表（删除）
        const list = document.getElementById('morph-video-list');
        if (list) {
            list.innerHTML = videos.map(v => `
                <div class="list-item">
                    <span class="list-text">${this.escapeHtml(v)}</span>
                    <button class="btn-danger btn-sm" data-del-video="${this.escapeHtml(v)}">删除</button>
                </div>`).join('') || '<p class="hint">视频库为空，点击右上角上传视频</p>';

            list.querySelectorAll('[data-del-video]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const name = btn.dataset.delVideo;
                    const r = await window.settingsAPI.deleteMorphVideo(name);
                    if (r && r.success) {
                        this.showToast('已删除视频: ' + name, 'info');
                        // 若某个变身引用了被删视频，清空该引用
                        (this.config.character?.morphs || []).forEach(m => {
                            if (m.animation === name) m.animation = '';
                        });
                        await this.refreshMorphVideos();
                        this.renderMorphList();
                    } else {
                        this.showToast((r && r.error) || '删除失败', 'error');
                    }
                });
            });
        }
    }

    loadMorphsValues() {
        this.renderMorphList();
        this.refreshMorphSounds();
        this.refreshMorphVideos();
    }

    // ============================================================
    // 文件浏览（通过主进程 dialog）
    // ============================================================

    setupFileBrowse() {
        document.querySelectorAll('.btn-browse').forEach(btn => {
            btn.addEventListener('click', async () => {
                const targetId = btn.dataset.target;
                const targetInput = document.getElementById(targetId);

                let result;
                // 壁纸图片走专用 upload IPC（自动复制到 wallpaper-images 目录）
                if (targetId === 'wallpaper-image-path') {
                    result = await window.settingsAPI.selectWallpaperImage();
                    if (result.success && result.path) {
                        targetInput.value = result.path;
                        // 立即触发壁纸预览
                        this.sendWallpaperPreview();
                        window.settingsAPI.changeWallpaperImage(result.path);
                        this.showToast('壁纸已更换', 'success');
                    }
                    return;
                }

                // 其它文件：普通选择 + 根据类型上传到 character-uploads 目录
                result = await window.settingsAPI.openFileDialog({
                    title: '选择文件',
                    filters: this.getFileFilters(btn.dataset.accept || '*', targetId)
                });

                if (result.success && result.filePath) {
                    await this.uploadIfCharacterFile(targetId, result.filePath, targetInput);
                }
            });
        });
    }

    /**
     * TTS 模型/参考音频：选中后调用上传 IPC，复制到 character-uploads 目录
     * 配置中保存的是 uploads 后的路径（打包后 resources 下的相对路径能稳定访问）
     */
    async uploadIfCharacterFile(targetId, srcPath, targetInput) {
        try {
            let uploadResult = null;
            if (targetId === 'tts-refer-audio') {
                // 参考音频会被复制到 IndexTTS 的 voices 目录，配置里保存文件名
                uploadResult = await window.settingsAPI.uploadAudio(srcPath);
            }

            if (uploadResult && uploadResult.success) {
                targetInput.value = uploadResult.name || uploadResult.path;
                this.showToast('已复制到 IndexTTS 音色库', 'success');
                this.refreshVoices(targetInput.value);
            } else {
                // 上传失败或不是支持的类型，仍把原路径填进去（允许用户直接填绝对路径）
                targetInput.value = srcPath;
            }
        } catch (e) {
            console.error('[Settings] 上传失败:', e);
            targetInput.value = srcPath;
            this.showToast('上传失败，保留原路径', 'error');
        }
    }

    getFileFilters(accept, targetId) {
        if (targetId === 'tts-refer-audio') {
            return [{ name: '音频文件', extensions: ['wav', 'mp3', 'flac', 'm4a', 'ogg'] }];
        }
        if (targetId === 'wallpaper-image-path') {
            return [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }];
        }
        return [{ name: '所有文件', extensions: ['*'] }];
    }

    // ============================================================
    // 保存
    // ============================================================

    setupSaveButton() {
        document.getElementById('btn-save-all').addEventListener('click', () => {
            this.saveAll();
        });
    }

    async saveAll() {
        // 收集所有页面的值并深度合并
        const collected = this.deepMerge(
            this.collectCharacterValues(),
            this.collectTTSValues(),
            this.collectLLMValues(),
            this.collectWallpaperValues(),
            this.collectDisplayValues(),
            this.collectFeaturesValues(),
            {
                character: {
                    morphs: this.config.character?.morphs || []
                }
            }
        );

        // 合并到当前配置
        const newConfig = this.deepMerge(this.config, collected);

        try {
            const result = await window.settingsAPI.saveConfig(newConfig);
            if (result.success) {
                this.config = newConfig;
                this.showToast('配置已保存', 'success');

                // 发送壁纸配置预览
                this.sendWallpaperPreview();
                return true;
            } else {
                this.showToast(`保存失败: ${result.error}`, 'error');
            }
        } catch (e) {
            this.showToast(`保存失败: ${e.message}`, 'error');
        }
        return false;
    }

    setupQuitButton() {
        document.getElementById('btn-quit').addEventListener('click', () => {
            window.settingsAPI.quit();
        });
    }

    setupRelaunchButton() {
        document.getElementById('btn-relaunch').addEventListener('click', () => {
            this.showToast('正在重启应用...', 'info');
            // 给 toast 一帧渲染时间，再由主进程 app.relaunch + exit
            setTimeout(() => window.settingsAPI.relaunch(), 200);
        });
    }

    // ============================================================
    // 配置更新监听
    // ============================================================

    setupConfigListener() {
        window.settingsAPI.onConfigUpdated((config) => {
            this.config = config;
            this.loadAllValues();
        });
    }

    // ============================================================
    // 工具方法
    // ============================================================

    loadAllValues() {
        this.loadCharacterValues();
        this.loadTTSValues();
        this.loadLLMValues();
        this.loadWallpaperValues();
        this.loadDisplayValues();
        this.loadMorphsValues();
        this.loadFeaturesValues();
        this.loadWallpaperList();
    }

    deepMerge(...objects) {
        const result = {};
        for (const obj of objects) {
            for (const key of Object.keys(obj)) {
                if (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
                    result[key] = this.deepMerge(result[key] || {}, obj[key]);
                } else {
                    result[key] = obj[key];
                }
            }
        }
        return result;
    }

    // ============================================================
    // 功能模块（记忆/日程/心情/搜索/网页/图片）
    // ============================================================

    setupFeaturesPage() {
        // 记忆（模块式：点击「添加」展开输入，不再常驻文本框）
        const memDrawer = document.getElementById('mem-drawer');
        const memInput = document.getElementById('mem-input');
        const submitMemory = async () => {
            const content = memInput.value.trim();
            if (!content) return;
            const res = await window.settingsAPI.addMemory({ content, category: 'manual' });
            if (res.success) {
                memInput.value = '';
                memDrawer.classList.add('hidden');
                this.refreshMemories();
                this.showToast('记忆已添加', 'success');
            } else {
                this.showToast('添加失败（内容为空或重复）', 'error');
            }
        };
        document.getElementById('btn-mem-add').addEventListener('click', () => {
            memDrawer.classList.toggle('hidden');
            if (!memDrawer.classList.contains('hidden')) memInput.focus();
        });
        document.getElementById('btn-mem-confirm').addEventListener('click', submitMemory);
        document.getElementById('btn-mem-cancel').addEventListener('click', () => {
            memInput.value = '';
            memDrawer.classList.add('hidden');
        });
        memInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitMemory();
            if (e.key === 'Escape') { memInput.value = ''; memDrawer.classList.add('hidden'); }
        });
        document.getElementById('btn-mem-clear').addEventListener('click', async () => {
            await window.settingsAPI.clearMemories();
            this.refreshMemories();
            this.showToast('记忆已清空', 'success');
        });

        // 日程（模块式：点击「新建」展开输入，不再常驻文本框）
        const schDrawer = document.getElementById('sch-drawer');
        const schInput = document.getElementById('sch-input');
        const submitSchedule = async () => {
            const title = schInput.value.trim();
            if (!title) return;
            const res = await window.settingsAPI.addSchedule({ title });
            if (res.success) {
                schInput.value = '';
                schDrawer.classList.add('hidden');
                this.refreshSchedule();
            } else {
                this.showToast(res.error || '添加失败', 'error');
            }
        };
        document.getElementById('btn-sch-add').addEventListener('click', () => {
            schDrawer.classList.toggle('hidden');
            if (!schDrawer.classList.contains('hidden')) schInput.focus();
        });
        document.getElementById('btn-sch-confirm').addEventListener('click', submitSchedule);
        document.getElementById('btn-sch-cancel').addEventListener('click', () => {
            schInput.value = '';
            schDrawer.classList.add('hidden');
        });
        schInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitSchedule();
            if (e.key === 'Escape') { schInput.value = ''; schDrawer.classList.add('hidden'); }
        });

        // 心情
        document.getElementById('btn-mood-refresh').addEventListener('click', () => this.refreshMood());

        // 图片
        document.getElementById('btn-upload-image').addEventListener('click', async () => {
            const res = await window.settingsAPI.uploadImage();
            if (res.success) {
                this.refreshImages();
                this.showToast('图片已上传', 'success');
            } else if (res.error) {
                this.showToast(res.error, 'error');
            }
        });
        document.getElementById('btn-refresh-images').addEventListener('click', () => this.refreshImages());

        // 心情变化实时更新（对话触发的心情广播）
        window.settingsAPI.onMoodChanged((mood) => {
            const el = document.getElementById('mood-value');
            if (el && mood && typeof mood.value === 'number') el.textContent = mood.value;
        });
    }

    loadFeaturesValues() {
        const features = this.config.features || {};
        const map = {
            compress: 'feature-compress',
            mood: 'feature-mood',
            schedule: 'feature-schedule',
            image: 'feature-image',
            tts: 'feature-tts',
            translation: 'feature-translation'
        };
        for (const [key, id] of Object.entries(map)) {
            const el = document.getElementById(id);
            if (el) el.checked = features[key] !== false;
        }
        this.refreshMemories();
        this.refreshSchedule();
        this.refreshMood();
        this.refreshImages();
    }

    collectFeaturesValues() {
        const map = {
            compress: 'feature-compress',
            mood: 'feature-mood',
            schedule: 'feature-schedule',
            image: 'feature-image',
            tts: 'feature-tts',
            translation: 'feature-translation'
        };
        const features = {};
        for (const [key, id] of Object.entries(map)) {
            const el = document.getElementById(id);
            features[key] = el ? el.checked : true;
        }
        return { features };
    }

    async refreshMemories() {
        const list = document.getElementById('mem-list');
        if (!list) return;
        const res = await window.settingsAPI.listMemories();
        const memories = res.memories || [];
        list.innerHTML = memories.map(m => `
            <div class="list-item">
                <span class="list-text">${this.escapeHtml(m.content)}</span>
                <span class="list-tag">${this.escapeHtml(m.category || '')}</span>
                <button class="btn-danger btn-sm" data-del-mem="${m.id}">删除</button>
            </div>`).join('') || '<p class="hint">暂无记忆</p>';
        list.querySelectorAll('[data-del-mem]').forEach(btn => {
            btn.addEventListener('click', async () => {
                await window.settingsAPI.deleteMemory(btn.dataset.delMem);
                this.refreshMemories();
            });
        });
    }

    async refreshSchedule() {
        const list = document.getElementById('sch-list');
        if (!list) return;
        const res = await window.settingsAPI.listSchedule();
        const items = res.items || [];
        list.innerHTML = items.map(s => `
            <div class="list-item">
                <input type="checkbox" ${s.done ? 'checked' : ''} data-done-sch="${s.id}">
                <span class="list-text" style="${s.done ? 'text-decoration:line-through;opacity:.6' : ''}">${this.escapeHtml(s.title)}</span>
                <button class="btn-danger btn-sm" data-del-sch="${s.id}">删除</button>
            </div>`).join('') || '<p class="hint">暂无日程</p>';
        list.querySelectorAll('[data-done-sch]').forEach(cb => {
            cb.addEventListener('change', async () => {
                await window.settingsAPI.setScheduleDone(cb.dataset.doneSch, cb.checked);
                this.refreshSchedule();
            });
        });
        list.querySelectorAll('[data-del-sch]').forEach(btn => {
            btn.addEventListener('click', async () => {
                await window.settingsAPI.deleteSchedule(btn.dataset.delSch);
                this.refreshSchedule();
            });
        });
    }

    async refreshMood() {
        const el = document.getElementById('mood-value');
        if (!el) return;
        const res = await window.settingsAPI.getMood();
        if (res.enabled === false) { el.textContent = '已关闭'; return; }
        el.textContent = res.value !== undefined ? res.value : '--';
    }

    async refreshImages() {
        const list = document.getElementById('image-list');
        if (!list) return;
        const res = await window.settingsAPI.listImages();
        const images = res.images || [];
        list.innerHTML = images.map(p => {
            const src = 'file:///' + String(p).replace(/\\/g, '/');
            return `<div class="image-item">
                <img class="uploaded-image" src="${this.escapeAttr(src)}" data-open-image="${this.escapeAttr(p)}" title="点击查看大图">
                <button class="image-del btn-danger btn-sm" data-del-image="${this.escapeAttr(p)}" title="删除">×</button>
            </div>`;
        }).join('') || '<p class="hint">暂无图片</p>';
        list.querySelectorAll('[data-open-image]').forEach(img => {
            img.addEventListener('click', async () => {
                await window.settingsAPI.openImage(img.dataset.openImage);
            });
        });
        list.querySelectorAll('[data-del-image]').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const r = await window.settingsAPI.deleteImage(btn.dataset.delImage);
                if (r.success) this.refreshImages();
                else this.showToast(r.error || '删除失败', 'error');
            });
        });
    }

    escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    escapeAttr(s) {
        return this.escapeHtml(s);
    }

    showToast(message, type = 'success') {
        // 移除已有 toast
        const existing = document.querySelector('.toast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => toast.classList.add('show'), 10);
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 2500);
    }
}

// 启动
const settingsApp = new SettingsApp();
