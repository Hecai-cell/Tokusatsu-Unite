// core/schedule.js - 日程管理（JSON 文件，本地持久化，纯逻辑，零 Electron 依赖）
// 条目结构：{ id, title, note, dueAt, done, createdAt, updatedAt }
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Schedule {
    constructor(filePath) {
        this.filePath = filePath;
        this.items = [];
        this._load();
    }

    _load() {
        try {
            if (fs.existsSync(this.filePath)) {
                this.items = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) || [];
            }
        } catch (e) {
            console.error('[Schedule] 加载日程失败，重置为空:', e.message);
            this.items = [];
        }
    }

    _save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(this.items, null, 2), 'utf8');
        } catch (e) {
            console.error('[Schedule] 保存日程失败:', e.message);
        }
    }

    add({ title, note = '', dueAt = null }) {
        const t = (title || '').trim();
        if (!t) return { success: false, error: '日程标题不能为空' };
        const item = {
            id: crypto.randomUUID(),
            title: t,
            note: (note || '').trim(),
            dueAt: dueAt || null,
            done: false,
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        this.items.push(item);
        this._save();
        return { success: true, item };
    }

    list({ showDone = true } = {}) {
        let list = this.items.slice();
        if (!showDone) list = list.filter(i => !i.done);
        // 未完成在前（按 dueAt 升序），已完成在后
        return list.sort((a, b) => {
            if (a.done !== b.done) return a.done ? 1 : -1;
            if (a.dueAt && b.dueAt) return a.dueAt - b.dueAt;
            if (a.dueAt) return -1;
            if (b.dueAt) return 1;
            return b.updatedAt - a.updatedAt;
        });
    }

    setDone(id, done = true) {
        const item = this.items.find(i => i.id === id);
        if (!item) return { success: false, error: '日程不存在' };
        item.done = !!done;
        item.updatedAt = Date.now();
        this._save();
        return { success: true, item };
    }

    update(id, patch) {
        const item = this.items.find(i => i.id === id);
        if (!item) return { success: false, error: '日程不存在' };
        if (patch.title !== undefined) item.title = (patch.title || '').trim();
        if (patch.note !== undefined) item.note = (patch.note || '').trim();
        if (patch.dueAt !== undefined) item.dueAt = patch.dueAt || null;
        if (patch.done !== undefined) item.done = !!patch.done;
        item.updatedAt = Date.now();
        this._save();
        return { success: true, item };
    }

    delete(id) {
        const before = this.items.length;
        this.items = this.items.filter(i => i.id !== id);
        if (this.items.length !== before) this._save();
        return { success: this.items.length !== before };
    }
}

module.exports = { Schedule };
