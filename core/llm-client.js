// core/llm-client.js - LLM 客户端（纯逻辑，零 Electron 依赖）
// 从旧 main/services/llm-router.js 抽取并扩展：
//   - chatStream：流式聊天（SSE / 某些本地服务返回完整 JSON 两种响应）
//   - chat：非流式聊天（供记忆提取/心情判断/上下文压缩/翻译等小请求复用）
const axios = require('axios');

class LLMClient {
    constructor(llmConfig) {
        this.updateConfig(llmConfig);
    }

    updateConfig(llmConfig) {
        this.llmConfig = llmConfig || {};
    }

    /**
     * 解析当前生效的 LLM 配置（本地/云端 + 云端缺配置自动回退本地）
     */
    _resolve() {
        let active = this.llmConfig.active || 'local';
        let settings = active === 'local' ? this.llmConfig.local : this.llmConfig.cloud;

        if ((!settings || !settings.api_url) && active !== 'local'
            && this.llmConfig.local && this.llmConfig.local.api_url) {
            active = 'local';
            settings = this.llmConfig.local;
        }

        if (!settings || !settings.api_url) {
            throw new Error('LLM 配置缺失：api_url 未设置');
        }
        console.log(`[LLM] 当前使用 ${active} · api_url=${settings.api_url} · model=${settings.model || '(未填)'}`);
        return { active, settings };
    }

    /**
     * 拼接 chat/completions 完整地址。
     * api_url 缺 /v1、/v1beta 版本路径时自动补 /v1（与模型列表拉取逻辑保持一致），
     * 避免用户填根地址（如 https://www.dmxapi.cn）时拼成错误的 /chat/completions。
     */
    _chatUrl(settings) {
        const base = String(settings.api_url || '').trim().replace(/\/+$/, '');
        if (/\/(v1|v1beta)$/i.test(base)) return base + '/chat/completions';
        return base + '/v1/chat/completions';
    }

    /**
     * 非流式聊天（返回完整文本）
     */
    async chat(messages, { temperature = 0.3, maxTokens = 1024 } = {}) {
        const { settings } = this._resolve();
        const url = this._chatUrl(settings);
        const model = settings.model || 'gpt-3.5-turbo';

        const body = { model, messages, stream: false, temperature };
        if (maxTokens) body.max_tokens = maxTokens;

        try {
            const response = await axios.post(url, body, {
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${settings.api_key || ''}`
                },
                timeout: 120000
            });

            let content = response.data?.choices?.[0]?.message?.content?.trim() || '';
            return this.filterThinkingContent(content);
        } catch (error) {
            const status = error.response?.status;
            const data = error.response?.data;
            console.error('[LLM] 非流式请求失败:', url, 'HTTP', status, JSON.stringify(data || error.message));
            throw error;
        }
    }

    /**
     * 流式聊天
     * @param {Array} messages
     * @param {Function} onChunk (chunk: string) => void
     */
    async chatStream(messages, onChunk) {
        const { active, settings } = this._resolve();
        const url = this._chatUrl(settings);
        const model = settings.model || 'gpt-3.5-turbo';

        const requestBody = {
            model,
            messages,
            stream: true,
            temperature: settings.temperature_enabled !== false
                ? (settings.temperature || 0.8)
                : undefined
        };
        Object.keys(requestBody).forEach(key => {
            if (requestBody[key] === undefined) delete requestBody[key];
        });

        try {
            const response = await axios.post(url, requestBody, {
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${settings.api_key || ''}`
                },
                responseType: 'stream',
                timeout: 600000
            });

            // 某些本地服务（如旧版 llama.cpp）返回完整 JSON 而非 SSE 流
            const contentType = (response.headers['content-type'] || '').toLowerCase();
            if (contentType.includes('application/json')) {
                const fullText = await new Promise((resolve, reject) => {
                    const chunks = [];
                    response.data.on('data', (c) => chunks.push(c));
                    response.data.on('end', () => {
                        try {
                            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                            resolve(parsed.choices?.[0]?.message?.content || '');
                        } catch (e) {
                            reject(new Error('LLM 响应 JSON 解析失败: ' + e.message));
                        }
                    });
                    response.data.on('error', reject);
                });
                const filtered = this.filterThinkingContent(fullText);
                if (filtered) onChunk(filtered);
                return;
            }

            // SSE 流式路径
            return new Promise((resolve, reject) => {
                let buffer = '';
                // 处理一条 "data:" 载荷；命中 [DONE] 时返回 true 表示流结束
                const handleData = (payload) => {
                    if (payload === '[DONE]') { resolve(); return true; }
                    try {
                        const parsed = JSON.parse(payload);
                        const content = parsed.choices?.[0]?.delta?.content;
                        if (content) {
                            const filtered = this.filterThinkingContent(content);
                            if (filtered) onChunk(filtered);
                        }
                    } catch (e) { /* 忽略不完整/非 JSON 数据 */ }
                    return false;
                };

                response.data.on('data', (chunk) => {
                    buffer += chunk.toString();
                    const lines = buffer.split('\n');
                    buffer = lines.pop();
                    for (const line of lines) {
                        const trimmed = line.trim();
                        if (!trimmed || !trimmed.startsWith('data:')) continue;
                        if (handleData(trimmed.slice(5).trim())) return;
                    }
                });
                response.data.on('end', () => {
                    const trimmed = buffer.trim();
                    if (trimmed.startsWith('data:')) handleData(trimmed.slice(5).trim());
                    resolve();
                });
                response.data.on('error', reject);
            });
        } catch (error) {
            const status = error.response?.status;
            const data = error.response?.data;
            console.error('[LLM] 流式请求失败:', url, 'HTTP', status, JSON.stringify(data || error.message));
            if (error.response) {
                throw new Error(`LLM 请求失败: HTTP ${error.response.status}`);
            }
            throw error;
        }
    }

    /**
     * 过滤思考标签内容
     */
    filterThinkingContent(text) {
        if (!text) return text;
        let filtered = text;
        filtered = filtered.replace(/<think>[\s\S]*?<\/think>/gi, '');
        filtered = filtered.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
        return filtered;
    }
}

module.exports = { LLMClient };
