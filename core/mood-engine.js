// core/mood-engine.js - 心情引擎（每轮对话后判断情绪涨跌，数值持久化）
// 数值 0~100，初始 50；持久化到 JSON：{ value, history: [{ts, delta, reason}] }
const fs = require('fs');
const path = require('path');

class MoodEngine {
    constructor(llmClient, filePath) {
        this.llmClient = llmClient;
        this.filePath = filePath;
        this.value = 50;
        this.history = [];
        this._load();
    }

    _load() {
        try {
            if (fs.existsSync(this.filePath)) {
                const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) || {};
                this.value = Number(data.value) || 50;
                this.history = Array.isArray(data.history) ? data.history : [];
            }
        } catch (e) {
            console.error('[MoodEngine] 加载心情失败，使用默认值:', e.message);
            this.value = 50;
            this.history = [];
        }
    }

    _save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify({ value: this.value, history: this.history }, null, 2), 'utf8');
        } catch (e) {
            console.error('[MoodEngine] 保存心情失败:', e.message);
        }
    }

    /**
     * 根据一轮对话判断心情变化，更新数值
     * @returns {Promise<{value:Number, delta:Number, reason:String}>}
     */
    async update(userMsg, aiMsg) {
        const prompt = [
            { role: 'system', content: '你是情绪判断引擎。分析这轮对话让 AI 伙伴（你）的心情如何变化。只输出 JSON：{"delta":-10到10的整数(负=心情变差,正=变好,0=无变化),"reason":"一句话原因"}。不要输出 JSON 之外的文字。' },
            { role: 'user', content: `用户：${userMsg}\nAI：${aiMsg}` }
        ];

        let delta = 0;
        let reason = '';
        try {
            const raw = await this.llmClient.chat(prompt, { temperature: 0.1, maxTokens: 120 });
            const parsed = this._parseJSON(raw);
            delta = Math.max(-10, Math.min(10, Number(parsed.delta) || 0));
            reason = (parsed.reason || '').trim();
        } catch (e) {
            console.warn('[MoodEngine] 心情判断失败:', e.message);
        }

        this.value = Math.max(0, Math.min(100, this.value + delta));
        const entry = { ts: Date.now(), delta, reason };
        this.history.push(entry);
        if (this.history.length > 100) this.history.shift();
        this._save();
        return { value: this.value, delta, reason };
    }

    get() {
        return { value: this.value, history: this.history.slice(-20) };
    }

    _parseJSON(text) {
        let s = (text || '').trim().replace(/```json/gi, '').replace(/```/g, '');
        const start = s.indexOf('{');
        const end = s.lastIndexOf('}');
        if (start === -1 || end === -1) return {};
        try {
            return JSON.parse(s.slice(start, end + 1));
        } catch (e) {
            return {};
        }
    }
}

module.exports = { MoodEngine };
