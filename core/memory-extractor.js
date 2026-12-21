// core/memory-extractor.js - 记忆提取（LLM 从对话提取事实/偏好，去重合并）
const { LLMClient } = require('./llm-client');

class MemoryExtractor {
    constructor(llmClient, memoryStore) {
        this.llmClient = llmClient;
        this.memoryStore = memoryStore;
    }

    /**
     * 从一轮对话中提取值得长期记住的事实/偏好
     * 返回新增的记忆数组（去重后可能为空）
     */
    async extract(userMsg, aiMsg) {
        const prompt = [
            { role: 'system', content: '你是记忆提取引擎。从下面这轮对话中提取关于「用户」值得长期记住的事实、偏好、习惯、计划或重要信息。只输出 JSON 数组，每个元素形如 {"content":"...","category":"...","importance":1到10}。category 取 preference(偏好)/fact(事实)/plan(计划)/relationship(关系)/other 之一。没有值得记的就输出 []。不要输出任何 JSON 之外的文字。' },
            { role: 'user', content: `用户：${userMsg}\nAI：${aiMsg}` }
        ];

        let result;
        try {
            result = await this.llmClient.chat(prompt, { temperature: 0.1, maxTokens: 600 });
        } catch (e) {
            console.warn('[MemoryExtractor] 提取失败:', e.message);
            return [];
        }

        const items = this._parseJSONArray(result);
        const added = [];
        for (const it of items) {
            if (!it || typeof it.content !== 'string') continue;
            const mem = this.memoryStore.add({
                content: it.content.trim(),
                category: it.category || 'other',
                importance: it.importance
            });
            if (mem) added.push(mem);
        }
        return added;
    }

    /** 从 LLM 输出中稳健解析 JSON 数组（容忍 markdown 代码块围栏） */
    _parseJSONArray(text) {
        if (!text) return [];
        let s = text.trim();
        s = s.replace(/```json/gi, '').replace(/```/g, '');
        const start = s.indexOf('[');
        const end = s.lastIndexOf(']');
        if (start === -1 || end === -1 || end <= start) return [];
        try {
            const arr = JSON.parse(s.slice(start, end + 1));
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            console.warn('[MemoryExtractor] JSON 解析失败:', e.message);
            return [];
        }
    }
}

module.exports = { MemoryExtractor };
