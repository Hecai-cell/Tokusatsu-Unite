// service-manager.js - AI 服务管理器
// 职责：启动/停止/健康检查 本地 AI 服务（ASR/TTS/BERT）
// 服务全部来自 userData/ai-services/ 目录（%APPDATA%\tokusatsu-unite\ai-services），由主进程直接 spawn python
// 注意：LLM 已改为「云端或用户自备的本地 OpenAI 兼容服务」，由配置 llm.local/llm.cloud 的 api_url 指定，
//       不再由本管理器拉起内置模型（内置 llama.cpp + gguf 已移除，见 PROJECT_GUIDE 第 11 节）。
// 状态与日志通过事件广播给控制台窗口

const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { Events } = require('../../shared/events');
const { configManager } = require('./config-manager');
const { app } = require('electron');

// ============================================================
// 服务定义（端口与健康检查路径与 my-neuro 接口协议一致）
// ============================================================
const SERVICE_DEFS = {
    asr: {
        name: '语音识别 ASR',
        desc: 'FunASR SenseVoiceSmall，端口 1000',
        port: 1000,
        healthPath: '/vad/status',
        maxWaitMs: 300000,      // 模型加载较慢，最长等 5 分钟
        script: 'asr_api.py'
    },
    tts: {
        name: '语音合成 TTS',
        desc: 'IndexTTS 2.5，端口 9005',
        port: 9005,
        healthPath: '/health',
        maxWaitMs: 300000,      // 首次加载模型较慢，最长等 5 分钟
        script: null            // 特殊：IndexTTS-Bundle 自带 venv 启动 app_api.py
    },
    bert: {
        name: '文本分类 BERT',
        desc: 'BERT 分类器，端口 6007',
        port: 6007,
        healthPath: '/openapi.json',
        maxWaitMs: 120000,
        script: 'omni_bert_api.py'
    }
};

// 运行状态: name -> { process, status, log[], startedAt, manualStop }
// status: stopped | starting | running | error
const state = {};

// 广播回调（index.js 注入 notifyAllWindows，避免循环依赖）
let broadcaster = null;

function setBroadcaster(fn) {
    broadcaster = fn;
}

function broadcast(channel, data) {
    if (broadcaster) broadcaster(channel, data);
}

function pushLog(name, line) {
    if (!state[name]) return;
    state[name].log.push(line);
    if (state[name].log.length > 200) state[name].log.shift();
    broadcast(Events.SERVICES_LOG, { service: name, line });
}

// ============================================================
// 路径解析
// ============================================================

function getAIRoot() {
    // AI 服务包位置（优先级从高到低）：
    // 1. 用户在设置页手动选择的目录（config.aiServicesPath，即用户解压 ai-services 到的位置）
    // 2. 开发模式（npm start）：项目根的 ai-services/（开发者本机全量服务，体积大不进安装包）
    // 3. 打包默认：userData 目录（%APPDATA%\tokusatsu-unite\ai-services），持久、免管理员权限
    try {
        const cfg = configManager.get();
        if (cfg && cfg.aiServicesPath && fs.existsSync(cfg.aiServicesPath)) {
            return cfg.aiServicesPath;
        }
    } catch (e) { /* 配置未就绪，走默认 */ }
    if (!app.isPackaged) {
        const devRoot = path.join(app.getAppPath(), 'ai-services');
        if (fs.existsSync(devRoot)) return devRoot;
    }
    return path.join(app.getPath('userData'), 'ai-services');
}

function getEnvPython() {
    return path.join(getAIRoot(), 'env', 'python.exe');
}

function getFullHubDir() {
    return path.join(getAIRoot(), 'full-hub');
}

/**
 * 检查内置 AI 服务包是否完整（供设置页提示缺失组件）
 * 完整包应包含：env/python.exe（ASR/BERT 解释器）、full-hub 脚本、IndexTTS-Bundle
 */
function getAIServicesStatus() {
    const root = getAIRoot();
    const required = [
        { key: 'python', label: 'Python 环境（env/python.exe）', file: path.join('env', 'python.exe') },
        { key: 'asr', label: '语音识别 ASR（full-hub/asr_api.py）', file: path.join('full-hub', 'asr_api.py') },
        { key: 'bert', label: '文本分类 BERT（full-hub/omni_bert_api.py）', file: path.join('full-hub', 'omni_bert_api.py') },
        { key: 'tts', label: '语音合成 TTS（IndexTTS-Bundle/app_api.py）', file: path.join('IndexTTS-Bundle', 'app_api.py') }
    ];
    const missing = required.filter(r => !fs.existsSync(path.join(root, r.file))).map(r => r.label);
    return { installed: missing.length === 0, dir: root, missing };
}

// ------------------------------------------------------------
// IndexTTS 2.5 目录解析（内置优先）
// 独立软件策略：IndexTTS 2.5 已整体内置到 ai-services/IndexTTS-Bundle，
// 运行时只从这里加载；仍保留 tts.indexRoot 作为可配置覆盖。
// 这样 electron-wallpaper-ai 单独打包后无需任何外部安装的 IndexTTS。
// ------------------------------------------------------------

/** 目录是否是有效的 IndexTTS 根目录（含 app_api.py） */
function isValidIndexRoot(dir) {
    return !!dir && fs.existsSync(path.join(dir, 'app_api.py'));
}

/** 解析 IndexTTS 根目录 */
function resolveIndexRoot() {
    const cfg = configManager.get();
    const tts = cfg.character?.tts || {};
    const candidates = [
        tts.indexRoot,
        path.join(getAIRoot(), 'IndexTTS-Bundle')
    ].filter(Boolean);
    for (const dir of candidates) {
        if (isValidIndexRoot(dir)) return dir;
    }
    return candidates[0];
}

/** 解析 IndexTTS 自带 Python（venv 优先） */
function resolveIndexPython(root) {
    const candidates = [
        path.join(root, '.venv', 'Scripts', 'python.exe'),
        path.join(root, 'build_venv', 'python', 'python.exe'),
        path.join(root, '.venv', 'bin', 'python')
    ];
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

/** 解析 IndexTTS 模型目录（默认 <root>/checkpoints） */
function resolveIndexModelDir(root = resolveIndexRoot()) {
    const cfg = configManager.get();
    const custom = cfg.character?.tts?.indexModelDir;
    if (custom) return path.isAbsolute(custom) ? custom : path.join(root, custom);
    return path.join(root, 'checkpoints');
}

/** IndexTTS 参考音频库目录（<root>/voices） */
function resolveIndexVoicesDir(root = resolveIndexRoot()) {
    return path.join(root, 'voices');
}

/** IndexTTS 说话人模型目录（<root>/runs，LoRA 存放在 runs/exp1_名称） */
function resolveIndexRunsDir(root = resolveIndexRoot()) {
    return path.join(root, 'runs');
}

// ============================================================
// 健康检查
// ============================================================

/**
 * 检查服务端口是否可访问
 * 返回 true 的条件：收到了 HTTP 响应（任意状态码，包括 404，说明服务已在监听）
 */
async function checkPort(port, healthPath = '/', timeout = 2000) {
    try {
        await axios.get(`http://127.0.0.1:${port}${healthPath}`, { timeout });
        return true;
    } catch (error) {
        if (error.response) return true;   // 有响应即服务在运行
        return false;                       // 连接拒绝/超时 = 未就绪
    }
}

async function probeService(name, timeout = 2000, signal) {
    const def = SERVICE_DEFS[name];
    if (!def) return {};
    try {
        const { data, status } = await axios.get(`http://127.0.0.1:${def.port}${def.healthPath}`, {
            timeout,
            signal,
            validateStatus: () => true
        });
        let ready = false;
        if (status >= 200 && status < 300) {
            if (name === 'asr') ready = typeof data?.active_connections === 'number';
            if (name === 'bert') ready = !!data?.paths?.['/classify']?.post;
            if (name === 'tts') {
                // IndexTTS 如果未配置预加载，按原有设计在第一次合成时加载说话人。
                const preloadSpeaker = configManager.get().character?.tts?.preloadSpeaker;
                ready = data?.status === 'ok' && (!preloadSpeaker ||
                    (data.model_loaded === true && data.speaker === preloadSpeaker));
            }
        }
        return { reachable: true, ready };
    } catch {
        return {};
    }
}

/**
 * 等待服务就绪，就绪后把状态置为 running 并广播
 */
async function pollUntilRunning(name, child) {
    const def = SERVICE_DEFS[name];
    const start = Date.now();
    while (Date.now() - start < def.maxWaitMs) {
        const svc = state[name];
        if (!svc || svc.process !== child || svc.manualStop) return false;
        const { ready } = await probeService(name);
        if (svc.process !== child || svc.manualStop) return false;
        if (ready) {
            svc.status = 'running';
            svc.startedAt = Date.now();
            pushLog(name, `✓ 服务就绪（端口 ${def.port}）`);
            broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));
            console.log(`[ServiceManager] ${name} 已就绪（端口 ${def.port}）`);
            return true;
        }
        await new Promise(r => setTimeout(r, 1500));
    }
    const svc = state[name];
    if (svc && svc.process === child && !svc.manualStop) {
        svc.status = 'error';
        pushLog(name, `✗ 等待 ${Math.round(def.maxWaitMs / 1000)}s 仍未就绪`);
        broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));
    }
    return false;
}

/**
 * LLM：已移除内置 llama-server 启动逻辑。
 * LLM 现在由配置 llm.local/llm.cloud 的 api_url 指向「云端 API」或「用户自备的本地 OpenAI 兼容服务」
 * （Ollama / LM Studio / llama.cpp 等），由 core/llm-client 直接请求，不再需要本管理器 spawn 子进程。
 */
// ============================================================
// 启动 / 停止
// ============================================================

/**
 * 启动单个服务（spawn 后立即返回，就绪靠 pollUntilRunning 异步转 running）
 */
async function startService(name, signal) {
    const def = SERVICE_DEFS[name];
    if (!def) return { ok: false, error: `未知服务: ${name}` };

    const { reachable, ready } = await probeService(name, 2000, signal);
    signal?.throwIfAborted();
    // 端口已被监听时沿用现有服务，包括外部启动的实例。
    if (ready) {
        if (!state[name]) state[name] = { process: null, status: 'stopped', log: [], startedAt: null, manualStop: false };
        if (state[name].status !== 'running') {
            state[name].status = 'running';
            pushLog(name, '✓ 检测到服务已在运行（外部启动）');
            broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));
        }
        return { ok: true, alreadyRunning: true };
    }

    // 正在启动中，避免重复 spawn
    if (reachable || state[name]?.process) {
        return { ok: true, alreadyStarting: true };
    }

    if (!state[name]) state[name] = { process: null, status: 'stopped', log: [], startedAt: null, manualStop: false };
    const svc = state[name];
    svc.manualStop = false;
    svc.status = 'starting';
    pushLog(name, '启动中...');
    broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));

    let child;
    try {
        if (name === 'tts') {
            // IndexTTS 2.5：用其自带 venv 启动 app_api.py（cwd 必须是根目录，
            // 因为 app_api.py 用相对路径访问 voices/ runs/ outputs/）
            const root = resolveIndexRoot();
            const python = resolveIndexPython(root);
            const apiScript = path.join(root, 'app_api.py');
            const modelDir = resolveIndexModelDir(root);
            if (!python) throw new Error('未找到 IndexTTS 的 Python 环境（.venv/Scripts/python.exe）: ' + root);
            if (!fs.existsSync(apiScript)) throw new Error('IndexTTS 目录不完整（缺少 app_api.py）: ' + root);
            if (!fs.existsSync(path.join(modelDir, 'config.yaml'))) throw new Error('IndexTTS 模型缺失: ' + modelDir);

            const cfg = configManager.get();
            const ttsCfg = cfg.character?.tts || {};
            const args = [
                '-u', apiScript,
                '--host', '127.0.0.1',
                '--port', String(def.port),
                '--model_dir', modelDir
            ];
            if (ttsCfg.preloadSpeaker) args.push('--preload_speaker', String(ttsCfg.preloadSpeaker));
            if (ttsCfg.accel) args.push('--accel');
            if (ttsCfg.qwenEmo) args.push('--qwen_emo');

            console.log(`[ServiceManager] 启动 IndexTTS: ${python} ${args.join(' ')}`);
            child = spawn(python, args, {
                cwd: root,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true
            });
        } else {
            // ASR / BERT：共用 conda env python，脚本在 full-hub 目录（模型路径相对脚本解析）
            const python = getEnvPython();
            const script = path.join(getFullHubDir(), def.script);
            if (!fs.existsSync(python)) throw new Error('Python 环境缺失: ' + python);
            if (!fs.existsSync(script)) throw new Error('服务脚本缺失: ' + script);
            console.log(`[ServiceManager] 启动 ${name}: ${python} ${script}`);
            child = spawn(python, [script], {
                cwd: getFullHubDir(),
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true
            });
        }
    } catch (e) {
        svc.status = 'error';
        pushLog(name, '✗ 启动失败: ' + e.message);
        broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));
        return { ok: false, error: e.message };
    }

    svc.process = child;
    svc.startedAt = Date.now();

    child.stdout.on('data', (data) => {
        data.toString().split(/\r?\n/).forEach(l => { if (l.trim()) pushLog(name, l.trim()); });
    });
    child.stderr.on('data', (data) => {
        data.toString().split(/\r?\n/).forEach(l => { if (l.trim()) pushLog(name, l.trim()); });
    });

    const onProcessEnd = (message) => {
        if (svc.process !== child) return;
        const wasRunning = svc.status === 'running';
        svc.process = null;
        svc.status = svc.manualStop || wasRunning ? 'stopped' : 'error';
        pushLog(name, svc.manualStop ? '已停止' : message);
        broadcast(Events.SERVICES_STATE_CHANGED, getServicePublicState(name));
    };
    child.once('error', error => onProcessEnd(`启动失败: ${error.message}`));
    child.once('exit', code => onProcessEnd(`进程退出（代码 ${code}）`));

    // 异步轮询就绪
    pollUntilRunning(name, child);

    return { ok: true };
}

/**
 * 按顺序启动全部服务（spawn 顺序 = asr → tts → bert，加载各自并行进行）
 */
async function startAllServices(signal) {
    const results = {};
    for (const name of Object.keys(SERVICE_DEFS)) {
        signal?.throwIfAborted();
        results[name] = await startService(name, signal);
    }
    return results;
}

/**
 * 停止单个服务
 */
function stopService(name) {
    const svc = state[name];
    if (!svc || !svc.process) return { ok: false, error: '服务未在运行' };
    svc.manualStop = true;
    try {
        exec(`taskkill /pid ${svc.process.pid} /f /t`);
        console.log(`[ServiceManager] 已停止 ${name} (pid ${svc.process.pid})`);
    } catch (e) {
        console.error(`[ServiceManager] 停止 ${name} 失败:`, e);
    }
    return { ok: true };
}

/**
 * 停止全部服务
 */
function stopAllServices() {
    for (const name of Object.keys(SERVICE_DEFS)) {
        stopService(name);
    }
}

// ============================================================
// 状态查询
// ============================================================

function getServicePublicState(name) {
    const def = SERVICE_DEFS[name];
    const svc = state[name] || { process: null, status: 'stopped', log: [], startedAt: null };
    return {
        key: name,
        name: def.name,
        desc: def.desc,
        port: def.port,
        status: svc.status,
        pid: svc.process ? svc.process.pid : null,
        startedAt: svc.startedAt,
        log: svc.log.slice(-8)
    };
}

/**
 * 获取全部服务状态（异步：对未由本进程 spawn 但端口已通的服务，标记为 running）
 */
async function getStatus() {
    const result = {};
    for (const name of Object.keys(SERVICE_DEFS)) {
        const svc = state[name];
        if (!svc?.process) {
            const { ready } = await probeService(name, 1200);
            if (ready && !state[name]?.process) {
                if (!state[name]) {
                    state[name] = { process: null, status: 'running', log: [], startedAt: Date.now(), manualStop: false };
                    pushLog(name, '✓ 检测到服务已在运行（外部启动）');
                } else if (state[name].status !== 'running') {
                    state[name].status = 'running';
                }
            } else if (state[name]?.status === 'running' && !state[name].process) {
                state[name].status = 'stopped';
            }
        }
        result[name] = getServicePublicState(name);
    }
    return result;
}

/**
 * 等待指定服务全部 running（「启动壁纸」联动用）
 * @param {string[]} names 服务名列表
 * @param {number} timeoutMs 总超时
 * @returns {Promise<{ok: boolean, pending: string[]}>}
 */
async function waitUntilRunning(names, timeoutMs = 480000, signal) {
    const { setTimeout: delay } = require('node:timers/promises');
    const deadline = Date.now() + timeoutMs;
    let pending = names;
    while (pending.length && Date.now() < deadline) {
        signal?.throwIfAborted();
        const timeout = Math.min(2000, deadline - Date.now());
        const checks = await Promise.all(names.map(name => probeService(name, timeout, signal)));
        signal?.throwIfAborted();
        pending = names.filter((name, index) => !checks[index].ready);
        if (pending.some(name => !SERVICE_DEFS[name] || state[name]?.status === 'error' || state[name]?.manualStop)) break;
        if (pending.length && Date.now() < deadline) {
            await delay(Math.min(1500, deadline - Date.now()), undefined, { signal });
        }
    }
    return { ok: pending.length === 0, pending };
}

module.exports = {
    SERVICE_DEFS,
    setBroadcaster,
    checkPort,
    startService,
    startAllServices,
    stopService,
    stopAllServices,
    getStatus,
    waitUntilRunning,
    getAIServicesStatus,
    getAIRoot,
    // IndexTTS 路径解析（供 tts-service / character.ipc 复用）
    resolveIndexRoot,
    resolveIndexPython,
    resolveIndexModelDir,
    resolveIndexVoicesDir,
    resolveIndexRunsDir
};
