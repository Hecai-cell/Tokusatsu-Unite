// chat.js - 独立聊天弹窗逻辑
// 特点：
//   1. 窗口只 hide 不销毁 → 消息历史天然保留
//   2. 打字消息本地加用户气泡；T 键语音的用户气泡由主进程广播 AI_USER_MESSAGE 补入
//   3. AI 流式回复先显日语原文，中文翻译作为副文本挂在同一条气泡内（语音仍是日语）
//   4. Q/Esc/关闭按钮 → reportClosed → 主进程 hide + 重新注册全局 T/Q/Esc

class ChatApp {
    constructor() {
        this.messagesEl = document.getElementById('chat-messages');
        this.inputEl = document.getElementById('chat-input');
        this.sendBtn = document.getElementById('chat-send');
        this.micBtn = document.getElementById('chat-mic');
        this.imageBtn = document.getElementById('chat-image');
        this.toolButtons = document.querySelectorAll('.tool-btn');
        this.recordingBar = document.getElementById('chat-recording');

        this.isWaiting = false;          // 等待 AI 流式回复期间禁止重复发送
        this.aiBubble = null;            // 当前流式 AI 气泡
        this.aiText = '';                // 当前流式累积原文
        this.micActive = false;          // 麦克风按钮本地高亮态（真实状态在覆盖层 ASR）

        this.init();
    }

    init() {
        // Enter 发送（Shift+Enter 或输入法组词中不发送）
        this.inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                this.sendText();
            }
        });

        this.sendBtn.addEventListener('click', () => this.sendText());

        // 工具按钮：快捷填入斜杠命令前缀
        this.toolButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                const prefix = { search: '/搜索 ', open: '/打开 ', schedule: '/日程 ' }[btn.dataset.tool] || '';
                this.inputEl.value = prefix;
                this.inputEl.focus();
            });
        });

        // 图片上传
        this.imageBtn.addEventListener('click', () => this.uploadImage());

        // 麦克风按钮：转发到覆盖层 ASR（采集常驻在覆盖层，不依赖本窗口焦点）
        this.micBtn.addEventListener('click', () => {
            window.chatAPI.requestPtt();
            this.micActive = !this.micActive;
            this.micBtn.classList.toggle('recording', this.micActive);
            this.recordingBar.classList.toggle('visible', this.micActive);
        });

        document.getElementById('chat-close').addEventListener('click', () => this.closeChat());

        // 弹窗内的退出键：
        //   Esc：除输入法组词中外始终关闭
        //   Q：仅输入框未聚焦时关闭（正在打字时 q 正常输入，满足中文/英文混输）
        document.addEventListener('keydown', (e) => {
            if (e.isComposing) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                this.closeChat();
            } else if ((e.key === 'q' || e.key === 'Q') &&
                       document.activeElement !== this.inputEl &&
                       !e.ctrlKey && !e.metaKey && !e.altKey) {
                this.closeChat();
            }
        });

        this.setupAIListeners();
        this.setupToggleListener();
        this.loadHistory();

        // 点击消息区不抢输入焦点之外，首次显示时主机会发 onToggle(true) 聚焦
        console.log('[Chat] 聊天弹窗渲染器已启动');
    }

    /**
     * 从主进程拉取对话历史并重建气泡。
     * 语音（T 键）与打字（本窗口）共用主进程里的同一份 conversationHistory，
     * 因此聊天窗首次打开 / 崩溃重载后都能看到完整历史（含语音轮次）。
     */
    async loadHistory() {
        try {
            const res = await window.chatAPI.getHistory();
            const history = (res && res.success && res.history) || [];
            for (const entry of history) {
                if (entry.role === 'user') {
                    this.addMessage('user', entry.content);
                } else if (entry.role === 'assistant') {
                    const bubble = this.addMessage('ai', entry.content);
                    if (entry.translated) {
                        const transEl = document.createElement('span');
                        transEl.className = 'msg-translation';
                        transEl.textContent = entry.translated;
                        bubble.appendChild(transEl);
                    }
                }
            }
            if (history.length > 0) {
                this.scrollToBottom();
                console.log(`[Chat] 已同步对话历史: ${history.length} 条`);
            }
        } catch (e) {
            console.warn('[Chat] 拉取对话历史失败:', e);
        }
    }

    // ============================================================
    // 显示 / 隐藏（主进程 Q 键驱动）
    // ============================================================

    setupToggleListener() {
        // payload 兼容布尔（旧）与对象 {visible, focusInput}（新）：
        // focusInput=false 用于「启动壁纸时默认打开聊天窗」——不偷设置页焦点
        window.chatAPI.onToggle((payload) => {
            const visible = typeof payload === 'object' && payload !== null ? !!payload.visible : !!payload;
            const focusInput = typeof payload === 'object' && payload !== null ? payload.focusInput !== false : true;

            if (visible) {
                if (focusInput) setTimeout(() => this.inputEl.focus(), 30);
            } else {
                this.inputEl.blur();
                this.micActive = false;
                this.micBtn.classList.remove('recording');
                this.recordingBar.classList.remove('visible');
            }
        });
    }

    closeChat() {
        // 通知主进程 hide（主进程同时重新注册壁纸全局快捷键）
        window.chatAPI.reportClosed();
        this.inputEl.blur();
    }

    // ============================================================
    // 发送文字
    // ============================================================

    async sendText() {
        const raw = this.inputEl.value.trim();
        if (!raw || this.isWaiting) return;

        // 斜杠命令 → 转自然语言，复用 core 的 agent 工具循环（AI 自动判断调用工具）
        const text = this.resolveSlashCommand(raw);
        if (text === null) return;

        this.addMessage('user', text);
        this.inputEl.value = '';

        this.isWaiting = true;
        this.sendBtn.disabled = true;
        this.aiText = '';
        this.aiBubble = this.addMessage('ai', '');
        this.aiBubble.classList.add('typing-dots');

        try {
            const images = this.pendingImages || [];
            this.pendingImages = [];
            const res = await window.chatAPI.sendMessage(text, images);
            if (res && res.success === false) {
                this.finishAIBubble(`[错误] ${res.error || '发送失败'}`);
            }
        } catch (e) {
            this.finishAIBubble(`[错误] ${e.message}`);
        } finally {
            this.isWaiting = false;
            this.sendBtn.disabled = false;
            this.inputEl.focus();
        }
    }

    // ============================================================
    // AI 流式响应
    // ============================================================

    setupAIListeners() {
        window.chatAPI.onChunk((chunk) => {
            if (!this.aiBubble) {
                // 兜底：T 键语音触发对话时本窗口尚未创建等待态
                this.aiBubble = this.addMessage('ai', '');
            }
            this.aiBubble.classList.remove('typing-dots');
            this.aiText += chunk;
            this.renderAIBubble();
            this.scrollToBottom();
        });

        window.chatAPI.onEnd((data) => {
            const full = (data && data.fullText) || this.aiText;
            // 空回复（如台词/变身关键词短路，未调用 LLM）：移除占位气泡，不留下空白 AI 气泡
            if (!full && this.aiBubble) {
                this.aiBubble.remove();
                this.aiBubble = null;
                this.aiText = '';
                return;
            }
            this.aiText = full;
            this.renderAIBubble();
            this.aiBubble = null;
            this.aiText = '';
            this.scrollToBottom();
        });

        // 日语原文 → 中文翻译：译文作为副文本挂在气泡内
        window.chatAPI.onTranslation((data) => {
            if (!data || !data.translated) return;
            // 优先找最后一条还没挂译文的 AI 气泡
            const aiBubbles = this.messagesEl.querySelectorAll('.msg.ai');
            const target = aiBubbles[aiBubbles.length - 1];
            if (!target) return;
            let transEl = target.querySelector('.msg-translation');
            if (!transEl) {
                transEl = document.createElement('span');
                transEl.className = 'msg-translation';
                target.appendChild(transEl);
            }
            transEl.textContent = data.translated;
            this.scrollToBottom();
        });

        // T 键语音识别出的用户文本（主进程补发）
        window.chatAPI.onUserMessage((data) => {
            if (data && data.text) this.addMessage('user', data.text);
        });

        window.chatAPI.onError((err) => {
            this.addMessage('error', (err && err.message) || 'AI 请求失败');
            if (this.aiBubble) this.finishAIBubble(this.aiText || '（无响应）');
        });

        // Agent 工具调用中间状态
        window.chatAPI.onToolCall((call) => {
            this.addMessage('tool', this.formatToolCall(call));
        });
        window.chatAPI.onToolResult((data) => {
            const label = { web_search: '搜索完成', open_url: '已打开网页', add_schedule: '日程已记录', list_schedule: '已列出日程' }[data.name] || '工具执行完成';
            this.addMessage('tool', `✅ ${label}`);
        });
    }

    /** 渲染当前 AI 气泡（原文 + 可能已有的译文） */
    renderAIBubble() {
        if (!this.aiBubble) return;
        const oldTrans = this.aiBubble.querySelector('.msg-translation');
        this.aiBubble.textContent = this.aiText;
        if (oldTrans) this.aiBubble.appendChild(oldTrans);
    }

    finishAIBubble(text) {
        if (this.aiBubble) {
            this.aiBubble.classList.remove('typing-dots');
            this.aiBubble.textContent = text;
            this.aiBubble = null;
        } else {
            this.addMessage('error', text);
        }
        this.aiText = '';
        this.scrollToBottom();
    }

    // ============================================================
    // 消息气泡
    // ============================================================

    addMessage(role, text) {
        const el = document.createElement('div');
        el.className = `msg ${role}`;
        el.textContent = text;
        this.messagesEl.appendChild(el);
        this.scrollToBottom();
        return el;
    }

    /** 图片消息气泡（仅本地展示，不做视觉理解） */
    addImageMessage(filePath) {
        const el = document.createElement('div');
        el.className = 'msg user image-msg';
        const img = document.createElement('img');
        img.className = 'msg-image';
        img.src = 'file://' + filePath;
        img.title = filePath;
        el.appendChild(img);
        this.messagesEl.appendChild(el);
        this.scrollToBottom();
    }

    async uploadImage() {
        try {
            const res = await window.chatAPI.uploadImage();
            if (res && res.success) {
                this.addImageMessage(res.filePath);
                this.pendingImages = this.pendingImages || [];
                this.pendingImages.push(res.filePath);
            } else if (res && res.error) {
                this.addMessage('error', res.error);
            }
        } catch (e) {
            this.addMessage('error', '图片上传失败: ' + e.message);
        }
    }

    /** 斜杠命令 → 自然语言（复用 core 的 agent 工具循环，AI 自动判断调用工具） */
    resolveSlashCommand(raw) {
        if (!raw.startsWith('/')) return raw;
        const m = raw.match(/^\/(搜索|打开|日程)\s*(.*)$/);
        if (!m) {
            this.addMessage('error', '未知命令。可用：/搜索 xxx、/打开 url、/日程 xxx');
            return null;
        }
        const [, action, arg] = m;
        const text = arg.trim();
        if (!text) {
            this.addMessage('error', `用法：/${action} 内容`);
            return null;
        }
        if (action === '搜索') return `请帮我搜索：${text}`;
        if (action === '打开') return `请帮我打开这个网页：${text}`;
        if (action === '日程') return `请帮我记一个日程：${text}`;
        return raw;
    }

    formatToolCall(call) {
        const args = call.arguments || {};
        switch (call.name) {
            case 'web_search': return `🔍 正在搜索：${args.query || ''}`;
            case 'open_url': return `🌐 正在打开网页：${args.url || ''}`;
            case 'add_schedule': return `📅 正在记日程：${args.title || ''}`;
            case 'list_schedule': return `📅 正在查看日程`;
            default: return `🔧 调用工具：${call.name}`;
        }
    }

    scrollToBottom() {
        this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }
}

window.addEventListener('error', (e) => {
    console.error('[Chat] 未捕获异常:', e.message, e.filename, e.lineno);
});
window.addEventListener('unhandledrejection', (e) => {
    console.error('[Chat] 未处理的 Promise 拒绝:', e.reason?.message || e.reason);
});

const chatApp = new ChatApp();
