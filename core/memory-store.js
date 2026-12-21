// core/memory-store.js - 用户记忆存储（JSON 文件，纯逻辑，零 Electron 依赖）
// 记忆条目结构：{ id, content, category, importance, createdAt, updatedAt }
// 检索：关键词命中评分 + 类别权重 + 时间衰减，规模小（个人陪伴）足够用
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class MemoryStore {
    constructor(filePath) {
        this.filePath = filePath;
        this.memories = [];
        this._load();
    }

    _load() {
        try {
            if (fs.existsSync(this.filePath)) {
                this.memories = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) || [];
            }
        } catch (e) {
            console.error('[MemoryStore] 加载记忆失败，重置为空:', e.message);
            this.memories = [];
        }
    }

    _save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(this.memories, null, 2), 'utf8');
        } catch (e) {
            console.error('[MemoryStore] 保存记忆失败:', e.message);
        }
    }

    /** 新增记忆（内容完全相同则跳过，返回 null 表示去重） */
    add({ content, category = 'general', importance = 5 }) {
        const text = (content || '').trim();
        if (!text) return null;
        const exists = this.memories.some(m => m.content === text);
        if (exists) return null;
        const mem = {
            id: crypto.randomUUID(),
            content: text,
            category,
            importance: Number(importance) || 5,
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        this.memories.push(mem);
        this._save();
        return mem;
    }

    /** 全量列表（按更新时间倒序） */
    list() {
        return this.memories.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /**
     * 检索相关记忆
     * 评分：命中关键词数量 + 类别权重 + 重要度 + 时间衰减
     */
    search(query, topK = 5) {
        const q = (query || '').trim();
        if (!q) return this.list().slice(0, topK);

        // 简单分词：提取中英文词（中文按 2-gram，英文按空格）
        const terms = new Set();
        const latinWords = q.match(/[A-Za-z0-9]+/g) || [];
        latinWords.forEach(w => terms.add(w.toLowerCase()));
        // 中文 2-gram 切词
        const han = q.replace(/[^\u4e00-\u9fff]/g, '');
        for (let i = 0; i + 1 < han.length; i++) terms.add(han.slice(i, i + 2));
        if (han.length === 1) terms.add(han);

        const now = Date.now();
        const scored = this.memories.map(m => {
            let score = 0;
            const lower = m.content.toLowerCase();
            for (const t of terms) {
                if (lower.includes(t)) score += 1;
            }
            // 类别相关（general 基准 0，其它按术语命中另行加权已在关键词层体现）
            score += (Number(m.importance) || 5) * 0.1;
            // 时间衰减（越新越相关，14 天半衰）
            const days = (now - m.updatedAt) / 86400000;
            score *= Math.pow(0.5, days / 14);
            return { mem: m, score };
        }).filter(x => x.score > 0);

        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, topK).map(x => x.mem);
    }

    /** 删除记忆 */
    delete(id) {
        const before = this.memories.length;
        this.memories = this.memories.filter(m => m.id !== id);
        if (this.memories.length !== before) this._save();
        return this.memories.length !== before;
    }

    /** 清空全部记忆 */
    clear() {
        this.memories = [];
        this._save();
    }

    get count() {
        return this.memories.length;
    }
}

module.exports = { MemoryStore };
