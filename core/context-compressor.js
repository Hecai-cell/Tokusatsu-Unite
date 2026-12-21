// core/context-compressor.js - 上下文压缩（历史过长时用 LLM 生成摘要）
class ContextCompressor {
    constructor(llmClient) {
        this.llmClient = llmClient;
    }

    /**
     * 把较早的历史压缩成一段摘要（保留最近几条原文）
     * @param {Array} history 完整历史（[{role, content}]）
     * @param {Number} keepRecent 保留最近 N 条原文
     * @returns {Array} 压缩后的消息数组（[摘要, ...最近原文]）
     */
    async compress(history, keepRecent = 6) {
        const older = history.slice(0, Math.max(0, history.length - keepRecent));
        const recent = history.slice(-keepRecent);
        if (older.length === 0) return history;

        const text = older.map(m => `${m.role === 'user' ? '用户' : 'AI'}：${m.content}`).join('\n');
        const prompt = [
            { role: 'system', content: '你是对话压缩引擎。把下面这段较早的对话压缩成一段简洁摘要，保留关键信息、用户提到的事实/偏好/未完成事项。只输出摘要正文，不要任何解释。' },
            { role: 'user', content: text }
        ];

        try {
            const summary = await this.llmClient.chat(prompt, { temperature: 0.2, maxTokens: 500 });
            if (!summary) return history;
            return [{ role: 'system', content: `[更早对话摘要]\n${summary}` }, ...recent];
        } catch (e) {
            console.warn('[ContextCompressor] 压缩失败，保留原文:', e.message);
            return history;
        }
    }
}

module.exports = { ContextCompressor };
