// core/ai-orchestrator.js - AI 对话编排器（纯逻辑，零 Electron 依赖）
// 职责：把「记忆注入 → 上下文压缩 → LLM 流式 → TTS → 翻译 → 记忆提取 → 心情更新」
//       整条 AI 链路串起来，通过 EventEmitter 输出结果事件：
//         chunk / end / translation / tts-audio / mood / error
// 表现层（main/）订阅这些事件并转发到窗口；core 不直接触碰任何 Electron API。
const { EventEmitter } = require('events');
const { LLMClient } = require('./llm-client');
const { MemoryStore } = require('./memory-store');
const { MemoryExtractor } = require('./memory-extractor');
const { ContextCompressor } = require('./context-compressor');
const { MoodEngine } = require('./mood-engine');
const { Schedule } = require('./schedule');
const { search: webSearch } = require('./web-search');

const MAX_MESSAGES = 18;

/** TTS 合成前文本清理：过滤 think/标签/动作表情标记/Unicode emoji，避免被读出来（参考 my-neuro 的 _cleanText） */
function cleanTextForTTS(text) {
    return (text || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<<[^>]*>>/g, '')                       // 情绪标记（my-neuro 约定 <<开心>>）
        .replace(/<[^>]+>/g, '')                         // HTML / 情绪标签 <笑>
        .replace(/\[[^\]]*\]/g, '')                      // [动作/表情]
        .replace(/【[^】]*】/g, '')                       // 【动作/表情】
        .replace(/（[^）]*）|\([^)]*\)/g, '')             // 全角/半角括号
        .replace(/\*[^*]*\*/g, '')                       // *动作*
        // 一劳永逸：白名单过滤——只保留「可朗读」字符（字母/数字/标点/空白/换行），
        // 其余（emoji、装饰符号、变体选择符、老式表情 ☺♥★ 等）一律删除，杜绝 LLM 输出表情导致 TTS 合成失败。
        // \p{L} 已含中日韩汉字/假名/拉丁/长音「ー」等所有字母，不会误删日文长音。
        .replace(/[^\p{L}\p{N}\p{P}\p{Z}\n\r]/gu, '')
        .replace(/[ \t]+/g, ' ')                         // 折叠连续空格
        .trim();
}

/** 取当前激活人设文本：优先 personas 里 activePersonaId 匹配项（否则第一项），退回旧 persona 字段 */
function getActivePersona(config) {
    const c = (config && config.character) || {};
    const personas = Array.isArray(c.personas) ? c.personas : [];
    if (personas.length) {
        const active = personas.find(p => p && p.id === c.activePersonaId) || personas[0];
        if (active) return (active.text || active.persona || '').trim();
    }
    return (c.persona || '').trim();
}

class AIOrchestrator extends EventEmitter {
    /**
     * @param {Object} deps 依赖注入（由 main 层提供）
     * @param {Function} deps.getConfig 返回当前配置对象
     * @param {Function} deps.ttsSynthesize (text, ttsConfig) => Promise<base64>  语音合成实现
     * @param {String} deps.memoryFilePath 记忆 JSON 路径
     * @param {String} deps.moodFilePath 心情 JSON 路径
     * @param {String} deps.scheduleFilePath 日程 JSON 路径
     */
    constructor({ getConfig, ttsSynthesize, openUrl, memoryFilePath, moodFilePath, scheduleFilePath }) {
        super();
        this.getConfig = getConfig;
        this.ttsSynthesize = ttsSynthesize;
        this.openUrl = openUrl || (() => Promise.resolve({ success: false, error: '未提供打开网页实现' }));
        this.llmClient = new LLMClient(getConfig().llm);
        this.memoryStore = new MemoryStore(memoryFilePath);
        this.memoryExtractor = new MemoryExtractor(this.llmClient, this.memoryStore);
        this.contextCompressor = new ContextCompressor(this.llmClient);
        this.moodEngine = new MoodEngine(this.llmClient, moodFilePath);
        this.schedule = new Schedule(scheduleFilePath);
        this.history = [];

        // 心情状态注入（LLM 动态描述，参考 my-neuro dynamic-persona：每 N 条消息刷新一次状态描述）
        this._moodStatus = '';
        this._moodStatusCount = 0;
        this._moodStatusFreq = 3; // 每 3 条消息重新生成一次状态，其余复用缓存
    }

    getHistory() {
        return this.history.map(m => ({
            role: m.role,
            content: m.content,
            translated: m.translated || null
        }));
    }

    clearHistory() {
        this.history = [];
    }

    /**
     * 发送一条用户消息，走完整 AI 链路
     * @returns {Promise<string>} 完整 AI 回复文本
     */
    async sendMessage(text, images) {
        const config = this.getConfig();
        this.llmClient.updateConfig(config.llm);
        const features = config.features || {};

        // 1. system prompt + 记忆注入（记忆内置，常开）+ 工具声明
        let systemPrompt = getActivePersona(config) ||
            config.llm?.system_prompt ||
            '你是一个友善的AI助手。';
        const memories = this.memoryStore.search(text, 5);
        if (memories.length) {
            systemPrompt += '\n\n[关于用户的长期记忆，仅作背景参考；回答语言必须严格遵守上面人设要求，不要被记忆的语言带偏]\n' +
                memories.map(m => '- ' + m.content).join('\n');
        }
        const toolPrompt = this.buildToolPrompt(features);
        if (toolPrompt) systemPrompt += toolPrompt;

        // 1.5 心情状态注入：LLM 动态描述（参考 my-neuro dynamic-persona），
        // 每 _moodStatusFreq 条消息重新生成一次「当前状态/心情」，追加到人设末尾，影响这轮回复语气。
        if (features.mood !== false) {
            this._moodStatusCount = (this._moodStatusCount || 0) + 1;
            if (this._moodStatusCount % this._moodStatusFreq === 1 || !this._moodStatus) {
                this._moodStatus = await this._generateMoodStatus(text).catch(() => this._moodStatus);
            }
            if (this._moodStatus) {
                systemPrompt += `\n\n（你现在的状态：${this._moodStatus}）`;
            }
        }

        // 2. 历史（上下文压缩可关停）
        let history = this.history.slice();
        if (features.compress !== false && history.length > MAX_MESSAGES) {
            history = await this.contextCompressor.compress(history, 6);
        }

        // 多模态：有图片时用 OpenAI 视觉格式（图片识别需要云端视觉模型，本地纯文本模型不支持）
        const userContent = (images && images.length)
            ? [{ type: 'text', text }, ...images.map(u => ({ type: 'image_url', image_url: { url: u } }))]
            : text;

        const messages = [
            { role: 'system', content: systemPrompt },
            ...history,
            { role: 'user', content: userContent }
        ];

        // 3. Agent 工具调用循环 + 最终回答
        let fullResponse = '';
        try {
            fullResponse = await this._agentLoop(messages, features);
            // 日语角色：检查输出是否为日语，否则用 LLM 重试纠正一次
            if (this._isJapanesePersona(config)) {
                fullResponse = await this._ensureJapanese(fullResponse, messages);
            }
            if (fullResponse) this.emit('chunk', fullResponse);
        } catch (e) {
            this.emit('error', { message: e.message });
            throw e;
        }

        // 4. 更新历史
        this.history.push({ role: 'user', content: text });
        this.history.push({ role: 'assistant', content: fullResponse });
        if (this.history.length > MAX_MESSAGES) this.history = this.history.slice(-MAX_MESSAGES);
        const assistantEntry = this.history[this.history.length - 1];

        this.emit('end', { fullText: fullResponse });

        // 5. TTS（可关停，fire-and-forget）
        if (features.tts !== false && fullResponse && fullResponse.trim()) {
            this.synthesizeAndPlay(fullResponse)
                .catch(e => console.error('[Orchestrator] TTS 失败:', e));
        }

        // 6. 翻译（可关停，不阻塞）
        if (features.translation !== false) {
            this._translate(fullResponse, config)
                .then(translated => {
                    if (!translated) return;
                    assistantEntry.translated = translated;
                    this.emit('translation', { fullText: fullResponse, translated });
                })
                .catch(e => console.warn('[Orchestrator] 翻译失败:', e.message));
        }

        // 7. 记忆提取（内置常开，fire-and-forget）
        this.memoryExtractor.extract(text, fullResponse)
            .catch(e => console.warn('[Orchestrator] 记忆提取失败:', e.message));

        // 8. 心情更新（可关停，fire-and-forget）
        if (features.mood !== false) {
            this.moodEngine.update(text, fullResponse)
                .then(mood => this.emit('mood', mood))
                .catch(e => console.warn('[Orchestrator] 心情更新失败:', e.message));
        }

        return fullResponse;
    }

    /**
     * 生成当前「状态/心情」描述（≤10 字），注入人设 prompt，影响这轮回复语气。
     * 参考 my-neuro dynamic-persona：结合当前心情值 + 用户消息，用 LLM 生成一句话状态。
     */
    async _generateMoodStatus(userText) {
        const moodValue = this.moodEngine ? this.moodEngine.value : 50;
        const messages = [
            {
                role: 'system',
                content: '你是状态描述器。结合当前心情值和用户消息，用10字以内描述AI此刻的状态/心情，用于影响这次回复的语气。只输出状态本身，不要解释、不要标点。'
            },
            {
                role: 'user',
                content: `当前心情值：${moodValue}/100。用户说："${userText}"`
            }
        ];
        const status = await this.llmClient.chat(messages, { temperature: 1.2, maxTokens: 40 });
        return (status || '').trim().slice(0, 20);
    }

    /** 判断当前人设是否要求日语输出（persona 含日文假名/日本語，或 TTS 参考语言为 ja） */
    _isJapanesePersona(config) {
        const persona = getActivePersona(config);
        const referLang = config.character?.tts?.referLanguage || '';
        return /日本語|日语|[\u3040-\u30ff]/.test(persona) || referLang === 'ja';
    }

    /**
     * 日语检查机制：若 LLM 输出不含日文假名（即可能用了中文/英文），
     * 追加纠正指令让 LLM 用日语重述一次；仍失败则返回原文兜底。
     */
    async _ensureJapanese(text, baseMessages) {
        if (!text || /[\u3040-\u30ff]/.test(text)) return text;
        try {
            const retryMessages = [
                ...baseMessages,
                { role: 'assistant', content: text },
                { role: 'user', content: '上一条回答必须只用日语重新说一遍（只输出日语，不要中文、英文或解释）。' }
            ];
            const fixed = await this.llmClient.chat(retryMessages, { temperature: 0.7, maxTokens: 2048 });
            if (fixed && /[\u3040-\u30ff]/.test(fixed)) return fixed;
        } catch (e) {
            console.warn('[Orchestrator] 日语纠正重试失败:', e.message);
        }
        return text;
    }

    /** TTS：合成后 emit 'tts-audio' 供表现层播放，并返回结果 */
    async synthesizeAndPlay(rawText) {
        const config = this.getConfig();
        const ttsConfig = config.character?.tts || {};
        const cleanText = cleanTextForTTS(rawText);
        if (!cleanText) {
            this.emit('error', { message: '本次回复全是动作/表情描述，无语音内容可读' });
            return { success: true, hasAudio: false, skipped: true, reason: 'empty-after-clean' };
        }
        let audioBase64;
        try {
            audioBase64 = await this.ttsSynthesize(cleanText, ttsConfig);
        } catch (e) {
            this.emit('error', { message: 'TTS 合成失败: ' + e.message });
            return { success: false, error: e.message };
        }
        if (!audioBase64) {
            this.emit('error', { message: 'TTS 返回空音频' });
            return { success: false, error: '空音频' };
        }
        this.emit('tts-audio', { audioBase64 });
        return { success: true, hasAudio: true };
    }

    /** 翻译 AI 回复（日语→中文等，用当前 LLM） */
    async _translate(text, config) {
        const translation = config.character?.translation || {};
        if (translation.enabled === false) return null;
        const target = translation.targetLanguage || 'zh';
        const langName = { zh: '简体中文', en: '英语' }[target] || target;
        const result = await this.llmClient.chat([
            { role: 'system', content: `你是翻译引擎。把用户发来的文本翻译成${langName}，只输出译文本身，不要任何解释。` },
            { role: 'user', content: text }
        ], { temperature: 0.3, maxTokens: 1024 });
        return result || null;
    }

    /** 网络搜索工具 */
    async searchWeb(query) {
        return webSearch(query);
    }

    // ============================================================
    // Agent 工具调用（提示词驱动，本地/云端通用）
    // ============================================================

    _toolsEnabled(features) {
        return features.search !== false || features.web !== false || features.schedule !== false;
    }

    /** 生成工具声明，拼进 system prompt */
    buildToolPrompt(features) {
        const tools = [];
        if (features.search !== false) {
            tools.push('web_search：{"name":"web_search","arguments":{"query":"搜索关键词"}}');
        }
        if (features.web !== false) {
            tools.push('open_url：{"name":"open_url","arguments":{"url":"https://..."}}');
        }
        if (features.schedule !== false) {
            tools.push('add_schedule：{"name":"add_schedule","arguments":{"title":"日程标题","note":"备注(可选)"}}');
            tools.push('list_schedule：{"name":"list_schedule","arguments":{}}');
        }
        if (!tools.length) return '';
        return '\n\n你可以使用以下工具。当需要搜索信息、打开网页或记录日程时，只输出一个工具调用，格式为：\n' +
            '<tool_call>{"name":"工具名","arguments":{...}}</tool_call>\n\n工具列表：\n' +
            tools.map(t => '- ' + t).join('\n') +
            '\n\n工具执行结果会以 JSON 回填给你，你再据此继续回答用户。若不需要工具，直接正常回答。';
    }

    /**
     * Agent 主循环：有工具时非流式循环（检测 <tool_call> 并执行），
     * 无工具时保持原有流式体验。
     */
    async _agentLoop(messages, features) {
        if (!this._toolsEnabled(features)) {
            let full = '';
            await this.llmClient.chatStream(messages, (chunk) => {
                full += chunk;
                this.emit('chunk', chunk);
            });
            return full;
        }

        const MAX_ROUNDS = 3;
        for (let round = 0; round <= MAX_ROUNDS; round++) {
            const roundText = await this.llmClient.chat(messages, { temperature: 0.7, maxTokens: 2048 });
            const calls = this.parseToolCalls(roundText);
            if (calls.length === 0) {
                return roundText;
            }
            messages.push({ role: 'assistant', content: roundText });
            for (const call of calls) {
                if (!this._isToolAllowed(call.name, features)) continue;
                this.emit('tool-call', call);
                let result;
                try {
                    result = await this.executeTool(call);
                } catch (e) {
                    result = { success: false, error: e.message };
                }
                messages.push({
                    role: 'user',
                    content: `工具 ${call.name} 执行结果（JSON）：\n${JSON.stringify(result)}`
                });
                this.emit('tool-result', { name: call.name, result });
            }
        }
        return await this.llmClient.chat(messages, { temperature: 0.7, maxTokens: 2048 });
    }

    /** 从 LLM 输出中解析 <tool_call>{json}</tool_call> */
    parseToolCalls(text) {
        const calls = [];
        const re = /<tool_call>([\s\S]*?)<\/tool_call>/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            try {
                const parsed = JSON.parse(m[1].trim());
                if (parsed && parsed.name) calls.push(parsed);
            } catch (e) { /* 忽略非法 JSON */ }
        }
        return calls;
    }

    _isToolAllowed(name, features) {
        if (name === 'web_search') return features.search !== false;
        if (name === 'open_url') return features.web !== false;
        if (name === 'add_schedule' || name === 'list_schedule') return features.schedule !== false;
        return false;
    }

    async executeTool(call) {
        const name = call.name;
        const args = call.arguments || {};
        switch (name) {
            case 'web_search':
                return await this.searchWeb(args.query || '');
            case 'open_url': {
                const url = String(args.url || '');
                if (!/^https?:\/\//i.test(url)) return { success: false, error: '仅支持 http/https 链接' };
                return await this.openUrl(url);
            }
            case 'add_schedule':
                return this.schedule.add({ title: args.title, note: args.note });
            case 'list_schedule':
                return { success: true, items: this.schedule.list() };
            default:
                return { success: false, error: '未知工具: ' + name };
        }
    }
}

module.exports = { AIOrchestrator, cleanTextForTTS };
