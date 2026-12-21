// tts-service.js - TTS 合成服务
// 支持：本地 IndexTTS 2.5（HTTP API）+ 云端 SiliconFlow CosyVoice / 阿里云 / 火山引擎 Seed TTS 3.0
// 说明：本项目后续要作为独立软件分离出去，IndexTTS 以「可配置目录 + 内置目录优先」的方式接入，
//      不依赖外部工程代码，只在运行时读取其模型/音色库。
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const serviceManager = require('./service-manager');

const AUDIO_EXTS = ['.wav', '.mp3', '.flac', '.m4a', '.ogg'];

/**
 * IndexTTS 语言判定（IndexTTS 2.5 使用 ZH / JA / EN）
 * - auto：按文本脚本判断
 * - 固定语言时，若文本脚本与配置明显不符（例如 LLM 偶尔输出英文），按文本修正，
 *   避免英文被强制当日语 G2P 硬读成「半英半日」的怪音。
 */
function normalizeIndexLanguage(text, configured) {
    const conf = (configured || 'auto').toLowerCase();
    const hasKana = /[\u3040-\u30ff]/.test(text);
    const hasHan = /[\u4e00-\u9fff]/.test(text);
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    const visible = text.replace(/\s/g, '').length || 1;

    if (conf === 'ja' || conf === 'zh' || conf === 'en') {
        // 纯拉丁文本 → 按英文，避免日语 G2P 乱读
        if (!hasKana && !hasHan && latin / visible > 0.6) return 'EN';
        if (conf === 'en' && hasKana) return 'JA';
        if (conf === 'en' && hasHan) return 'ZH';
        return conf.toUpperCase();
    }

    if (hasKana) return 'JA';
    if (latin / visible > 0.5) return 'EN';
    return 'ZH';
}

/**
 * 根据 LLM 生成文本自动适配推理参数
 * - 文本越短，推理步数越低（更快）；越长/越复杂，步数提高（更稳、更少吞字）
 * - 分段长度按语种匹配，避免超长句被截断
 * 说明：这里的“轮数”对应 IndexTTS 的推理步数 diffusion_steps（不是训练轮数）
 */
function buildIndexParams(text, ttsConfig, lang) {
    const len = text.length;
    const auto = ttsConfig.autoTune !== false;
    const baseSteps = parseInt(ttsConfig.diffusionSteps, 10) || 25;

    let steps;
    if (auto) {
        if (len <= 24) steps = 20;
        else if (len <= 80) steps = 25;
        else steps = 32;
    } else {
        steps = baseSteps;
    }
    steps = Math.max(10, Math.min(64, steps));

    const defaultMaxTokens = lang === 'EN' ? 120 : 160;
    const maxTokens = parseInt(ttsConfig.maxTextTokensPerSegment, 10) || defaultMaxTokens;

    return {
        lang,
        fp16: ttsConfig.fp16 !== false,
        diffusion_steps: steps,
        max_text_tokens_per_segment: maxTokens,
        segment_pause_ms: parseInt(ttsConfig.segmentPauseMs, 10) || 300,
        duration_factor: parseFloat(ttsConfig.durationFactor) || 1.0,
        do_sample: true,
        top_p: 0.8,
        top_k: 30,
        temperature: 0.4,
        num_beams: 3,
        repetition_penalty: 8.0,
        emo_control_method: 0,   // 0=跟随参考音频情绪（最稳定）
        return_type: 'file'
    };
}

/**
 * 解析传给 IndexTTS 的参考音频文件名
 * IndexTTS 的 /tts 接口只接受 voices/ 目录内的文件名，因此统一把音频收进 voices。
 */
function resolveIndexVoiceName(ttsConfig) {
    const voicesDir = serviceManager.resolveIndexVoicesDir();
    const configuredName = (ttsConfig.referAudioName || '').trim();
    const configuredPath = (ttsConfig.referAudioPath || '').trim();
    const name = configuredName || (configuredPath ? path.basename(configuredPath) : '');

    if (name) {
        // 已在 voices 目录中
        if (fs.existsSync(path.join(voicesDir, name))) return name;
        // 配置的是不带扩展名的名字
        for (const ext of AUDIO_EXTS) {
            if (fs.existsSync(path.join(voicesDir, name + ext))) return name + ext;
        }
        // 配置的是外部绝对路径 → 复制进 voices（兼容旧配置迁移）
        // 仅当文件名与配置的 referAudioName 一致时才复制，避免拿到过期的旧音频
        const pathName = configuredPath ? path.basename(configuredPath) : '';
        const canCopy = configuredPath && (!configuredName || pathName === configuredName);
        if (canCopy && fs.existsSync(configuredPath) && fs.statSync(configuredPath).isFile()) {
            fs.mkdirSync(voicesDir, { recursive: true });
            const dest = path.join(voicesDir, path.basename(configuredPath));
            fs.copyFileSync(configuredPath, dest);
            console.log('[TTS] 参考音频已复制到 IndexTTS voices:', dest);
            return path.basename(dest);
        }
    }

    // 兜底：使用 voices 目录中的第一个可用音频
    try {
        const files = fs.readdirSync(voicesDir)
            .filter(f => AUDIO_EXTS.includes(path.extname(f).toLowerCase()))
            .sort();
        return files[0] || '';
    } catch (e) {
        return '';
    }
}

/**
 * 按句子边界切分长文本，每段不超过 maxLen，避免长文本让 IndexTTS 崩溃。
 */
function splitTextBySentences(text, maxLen = 100) {
    const t = String(text || '').trim();
    if (t.length <= maxLen) return [t];
    const sentences = t.match(/[^。！？!?…\n]+[。！？!?…\n]*/g) || [t];
    const parts = [];
    let cur = '';
    for (const s of sentences) {
        if (!s) continue;
        if (cur && (cur + s).length > maxLen) {
            parts.push(cur);
            cur = '';
        }
        cur += s;
        while (cur.length > maxLen) {
            parts.push(cur.slice(0, maxLen));
            cur = cur.slice(maxLen);
        }
    }
    if (cur) parts.push(cur);
    return parts;
}

/**
 * 拼接多段 WAV（同为 16bit PCM 标准 44 字节头）为一个 wav 二进制。
 * 取第一段头，拼接所有段 data 块，并修正 RIFF/data 长度字段。
 */
function concatWavBuffers(buffers) {
    if (!buffers.length) return Buffer.alloc(0);
    if (buffers.length === 1) return buffers[0];
    const HEADER = 44;
    const header = buffers[0].subarray(0, HEADER);
    const pcm = Buffer.concat(buffers.map(b => b.subarray(HEADER)));
    const out = Buffer.concat([header, pcm]);
    out.writeUInt32LE(36 + pcm.length, 4);  // RIFF size = 36 + data size
    out.writeUInt32LE(pcm.length, 40);      // data size
    return out;
}

/**
 * 将二进制转 base64
 */
function bufferToBase64(buffer) {
    return Buffer.from(buffer).toString('base64');
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 解析 provider：兼容 'cloud-siliconflow' / 'siliconflow' / 'local' 三种
 */
function normalizeProvider(provider) {
    if (!provider) return 'local';
    if (provider.startsWith('cloud-')) return provider.slice(6);
    return provider;
}

/**
 * 规范化云服务地址：缺协议时补 https://，去掉尾部斜杠。
 * 用户常只填域名（如 voice.cn-beijing.volces.com），axios 会直接报 ERR_INVALID_URL。
 */
function normalizeBaseUrl(raw, fallback) {
    let s = String(raw || '').trim();
    if (!s) return fallback || '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    return s.replace(/\/+$/, '');
}

/**
 * 调用本地 IndexTTS 2.5 API
 * 接口：POST {localUrl}/tts（默认 http://127.0.0.1:9005）
 * JSON body：{speaker, audio, text, lang, fp16, diffusion_steps, ...}
 * 返回：wav 二进制
 */
async function synthesizeLocal(text, ttsConfig) {
    const baseUrl = (ttsConfig.localUrl || 'http://127.0.0.1:9005').replace(/\/+$/, '');
    let port = 9005;
    try {
        const parsed = new URL(baseUrl);
        port = parseInt(parsed.port, 10) || 9005;
    } catch (e) { /* 用默认端口 */ }

    // 1. 服务未就绪则自动启动（IndexTTS 首次加载模型可能需要数分钟）
    const ready = await serviceManager.checkPort(port, '/health', 2000);
    if (!ready) {
        try {
            console.log('[TTS] 本地服务未就绪，自动启动 IndexTTS 2.5...');
            await serviceManager.startService('tts');
            const ok = await serviceManager.waitUntilRunning(['tts'], 300000);
            if (!ok.ok) throw new Error('TTS 服务启动超时');
        } catch (e) {
            console.warn('[TTS] 自动启动本地 TTS 失败:', e.message);
            throw new Error('本地 TTS 服务未就绪且自动启动失败: ' + e.message);
        }
    }

    // 2. 说话人（LoRA）与参考音频（音色）
    const speaker = (ttsConfig.speaker || 'default').trim() || 'default';
    const voiceName = resolveIndexVoiceName(ttsConfig);
    if (!voiceName) {
        throw new Error('IndexTTS 需要参考音频：请在设置页上传角色参考音频（会复制到 voices 目录）');
    }

    // 3. 长文本按句子分段逐段合成，避免一次性喂给 IndexTTS 导致崩溃。
    //    段间加延迟、失败自动重试并降步数，尽量让多段长文本一次成功。
    const segments = splitTextBySentences(text, 100);
    const buffers = [];

    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        let lastError = null;

        for (let attempt = 0; attempt < 3; attempt++) {
            const lang = normalizeIndexLanguage(seg, ttsConfig.textLanguage);
            const params = buildIndexParams(seg, ttsConfig, lang);
            // 重试时降低推理步数，减小本地服务压力（常能缓解连续推理导致的失败）
            if (attempt > 0) params.diffusion_steps = Math.max(10, params.diffusion_steps - 8);

            const body = { speaker, audio: voiceName, text: seg, ...params };

            console.log('[TTS] 请求 IndexTTS:', baseUrl + '/tts',
                '语言:', lang,
                '推理步数:', params.diffusion_steps,
                '说话人:', speaker,
                '参考音频:', voiceName,
                '文本长度:', seg.length,
                `分段: ${i + 1}/${segments.length}`,
                `尝试: ${attempt + 1}/3`);

            try {
                const response = await axios.post(baseUrl + '/tts', body, {
                    headers: { 'Content-Type': 'application/json' },
                    responseType: 'arraybuffer',
                    timeout: 180000
                });

                if (response.status !== 200 || !response.data || response.data.byteLength === 0) {
                    throw new Error(`本地 TTS 响应异常: HTTP ${response.status}`);
                }

                buffers.push(Buffer.from(response.data));
                lastError = null;
                break;
            } catch (err) {
                lastError = err;
                const detail = err.response
                    ? `HTTP ${err.response.status}`
                    : (err.code === 'ECONNABORTED' ? '请求超时(180s)' : (err.code || err.message));
                console.warn(`[TTS] 第 ${i + 1} 段第 ${attempt + 1} 次合成失败: ${detail}`);
                if (attempt < 2) await sleep(600 * (attempt + 1)); // 退避后重试
            }
        }

        if (lastError) {
            const detail = lastError.response
                ? `HTTP ${lastError.response.status}`
                : (lastError.code === 'ECONNABORTED' ? '请求超时(180s)' : (lastError.message || '未知错误'));
            throw new Error(`长文本第 ${i + 1}/${segments.length} 段合成失败: ${detail}`);
        }

        // 段间小延迟，避免连续请求瞬间压垮 IndexTTS（多段长文本尤其重要）
        if (i < segments.length - 1) await sleep(300);
    }

    const merged = concatWavBuffers(buffers);
    console.log('[TTS] IndexTTS 合成完成, 总段数:', segments.length, '总字节数:', merged.length);
    return bufferToBase64(merged);
}

/**
 * OpenAI 兼容云端语音合成（SiliconFlow / dmxapi 等）
 * 接口：POST {cloudApiUrl}/v1/audio/speech
 * body: { model, input, voice, response_format: 'wav' }
 */
async function synthesizeOpenAICompat(text, ttsConfig) {
    if (!ttsConfig.cloudApiKey) {
        throw new Error('云端 TTS API Key 未设置');
    }
    const baseUrl = normalizeBaseUrl(ttsConfig.cloudApiUrl, 'https://api.siliconflow.cn');
    // 用户可能直接粘贴了带 /v1 的地址，避免拼成 /v1/v1/audio/speech
    const apiUrl = /\/v1$/i.test(baseUrl) ? baseUrl + '/audio/speech' : baseUrl + '/v1/audio/speech';
    const model = ttsConfig.cloudModel || 'FunAudioLLM/CosyVoice2-0.5B';
    const voice = ttsConfig.cloudVoice || '';

    const body = {
        model,
        input: text,
        response_format: 'wav'
    };
    if (voice) body.voice = voice;

    console.log('[TTS] 请求云端 TTS:', apiUrl, '模型:', model, voice || '(默认音色)');

    try {
        const response = await axios.post(apiUrl, body, {
            headers: {
                'Authorization': `Bearer ${ttsConfig.cloudApiKey}`,
                'Content-Type': 'application/json'
            },
            responseType: 'arraybuffer',
            timeout: 60000
        });

        const contentType = String(response.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('json') || contentType.includes('text')) {
            // 部分平台鉴权/参数错误时返回 200 + JSON 错误体
            const msg = Buffer.from(response.data).toString('utf8').slice(0, 300);
            throw new Error(`云端 TTS 返回错误: ${msg}`);
        }
        if (response.status !== 200 || !response.data || response.data.byteLength === 0) {
            throw new Error(`云端 TTS 响应异常: HTTP ${response.status}`);
        }

        console.log('[TTS] 云端 TTS 合成完成, 字节数:', response.data.byteLength);
        return bufferToBase64(response.data);
    } catch (err) {
        if (err.response && err.response.data) {
            const msg = err.response.data.toString
                ? err.response.data.toString('utf8').slice(0, 300)
                : JSON.stringify(err.response.data).slice(0, 300);
            throw new Error(`云端 TTS 请求失败: HTTP ${err.response.status}: ${msg}`);
        }
        throw err;
    }
}

// ============================================================
// 阿里云智能语音交互（NLS）TTS
// 接口：POST https://nls-gateway.cn-shanghai.aliyuncs.com/stream/v1/tts
// 鉴权二选一：
//   1) 手工 Token：设置页「API Key / Token」直接填（24 小时有效）
//   2) 阿里云 AK/SK：设置页填 AccessKeyId + AccessKeySecret，自动 CreateToken 并缓存
// 字段映射：cloudVoice = AppKey，cloudApiKey = Token，cloudAccessKeyId/Secret = AK/SK
// ============================================================

let aliyunTokenCache = { token: '', expireAt: 0 };

/** 阿里云 RPC 签名用的 URL 编码（RFC 3986） */
function aliyunPercentEncode(value) {
    return encodeURIComponent(String(value))
        .replace(/\+/g, '%20')
        .replace(/\*/g, '%2A')
        .replace(/%7E/g, '~');
}

/**
 * 用 AccessKeyId / AccessKeySecret 调 CreateToken 换取临时 Token（24h）。
 * 走阿里云 RPC 风格 HMAC-SHA1 签名，结果按过期时间缓存。
 */
async function getAliyunToken(accessKeyId, accessKeySecret) {
    const now = Math.floor(Date.now() / 1000);
    if (aliyunTokenCache.token && aliyunTokenCache.expireAt - now > 300) {
        return aliyunTokenCache.token;
    }

    const params = {
        AccessKeyId: accessKeyId,
        Action: 'CreateToken',
        Format: 'JSON',
        RegionId: 'cn-shanghai',
        SignatureMethod: 'HMAC-SHA1',
        SignatureNonce: crypto.randomUUID(),
        SignatureVersion: '1.0',
        Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        Version: '2019-02-28'
    };

    const canonical = Object.keys(params)
        .sort()
        .map(k => `${aliyunPercentEncode(k)}=${aliyunPercentEncode(params[k])}`)
        .join('&');
    const stringToSign = `GET&${aliyunPercentEncode('/')}&${aliyunPercentEncode(canonical)}`;
    const signature = crypto
        .createHmac('sha1', accessKeySecret + '&')
        .update(stringToSign)
        .digest('base64');

    const query = `${canonical}&Signature=${aliyunPercentEncode(signature)}`;
    const url = `https://nls-meta.cn-shanghai.aliyuncs.com/?${query}`;

    try {
        const resp = await axios.get(url, { timeout: 15000 });
        const data = resp.data || {};
        const token = data.Token && data.Token.Id;
        if (!token) {
            throw new Error(JSON.stringify(data).slice(0, 300));
        }
        const expireTime = Number(data.Token.ExpireTime) || (now + 23 * 3600);
        aliyunTokenCache = { token, expireAt: expireTime };
        console.log('[TTS] 阿里云 Token 获取成功，有效期至:', new Date(expireTime * 1000).toLocaleString());
        return token;
    } catch (err) {
        const detail = err.response && err.response.data
            ? (typeof err.response.data === 'string' ? err.response.data : JSON.stringify(err.response.data)).slice(0, 300)
            : (err.code || err.message);
        throw new Error(`阿里云 Token 获取失败: ${detail}`);
    }
}

async function synthesizeAliyun(text, ttsConfig) {
    const appKey = (ttsConfig.cloudVoice || '').trim(); // cloudVoice 存 AppKey
    if (!appKey) {
        throw new Error('阿里云 TTS 需要 AppKey：请在设置页「AppKey」字段填写');
    }

    let token = (ttsConfig.cloudApiKey || '').trim(); // cloudApiKey 可存手工 Token
    if (!token) {
        const akId = (ttsConfig.cloudAccessKeyId || '').trim();
        const akSecret = (ttsConfig.cloudAccessKeySecret || '').trim();
        if (!akId || !akSecret) {
            throw new Error('阿里云 TTS 需要 Token，或 AccessKeyId + AccessKeySecret（自动获取 Token）');
        }
        token = await getAliyunToken(akId, akSecret);
    }

    const url = 'https://nls-gateway.cn-shanghai.aliyuncs.com/stream/v1/tts';
    const body = {
        appkey: appKey,
        text,
        token,
        format: 'wav',
        sample_rate: 16000
    };
    console.log('[TTS] 请求阿里云 TTS, AppKey:', appKey, '文本长度:', text.length);

    try {
        const response = await axios.post(url, body, {
            headers: { 'Content-Type': 'application/json' },
            responseType: 'arraybuffer',
            timeout: 30000
        });
        const contentType = String(response.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('json') || contentType.includes('text')) {
            const msg = Buffer.from(response.data).toString('utf8').slice(0, 300);
            throw new Error(`阿里云 TTS 返回错误: ${msg}`);
        }
        if (!response.data || response.data.byteLength === 0) {
            throw new Error('阿里云 TTS 未返回音频');
        }
        console.log('[TTS] 阿里云 TTS 合成完成, 字节数:', response.data.byteLength);
        return bufferToBase64(response.data);
    } catch (err) {
        if (err.response && err.response.data && !String(err.message).startsWith('阿里云')) {
            const msg = Buffer.from(err.response.data).toString('utf8').slice(0, 300);
            throw new Error(`阿里云 TTS 请求失败: HTTP ${err.response.status}: ${msg}`);
        }
        throw err;
    }
}

/**
 * 火山引擎 / 豆包 Seed TTS 3.0（方舟）
 * 接口：POST {baseUrl}/api/v3/text-to-speech/{voice_id}/streaming
 * 鉴权：Header X-Api-Key
 * 请求体：{ model_id, text, language_code, output_format, voice_settings }
 * 返回：JSONL 事件流，每个事件的 audio 字段是 base64 音频片段，拼接后即完整音频
 * 文档：https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming
 *
 * 设置页字段映射：
 *   cloudApiUrl  → 接口地址（默认 https://voice.cn-beijing.volces.com）
 *   cloudApiKey  → API Key（火山方舟/豆包语音的 X-Api-Key）
 *   cloudVoice   → 音色 ID（voice_id）
 *   cloudModel   → 模型 ID（默认 doubao-seed-tts-3.0）
 */
async function synthesizeVolcengine(text, ttsConfig) {
    const apiKey = (ttsConfig.cloudApiKey || '').trim();
    if (!apiKey) {
        throw new Error('火山引擎 TTS 需要 API Key：请在设置页「API Key」填火山方舟/豆包语音的专属 API Key（X-Api-Key）');
    }
    const voiceId = (ttsConfig.cloudVoice || '').trim();
    if (!voiceId) {
        throw new Error('火山引擎 TTS 需要音色 ID：请在设置页「音色 ID」填 voice_id');
    }

    const baseUrl = normalizeBaseUrl(ttsConfig.cloudApiUrl, 'https://voice.cn-beijing.volces.com');
    let model = (ttsConfig.cloudModel || '').trim();
    // 火山引擎只接受豆包 / Seed 系模型；留空或误填了其它厂商模型名时回落到默认
    if (!model || !/^(doubao|seed)/i.test(model)) model = 'doubao-seed-tts-3.0';
    // 统一成官方小写模型 id（用户常写成 Doubao-Seed-TTS-3.0）
    if (/^doubao-seed-tts-3\.0$/i.test(model)) model = 'doubao-seed-tts-3.0';
    const url = `${baseUrl}/api/v3/text-to-speech/${encodeURIComponent(voiceId)}/streaming`;

    const body = {
        model_id: model,
        text,
        language_code: 'auto',
        // 注意：output_format 是对象（format/sample_rate/bit_rate），不是字符串
        output_format: { format: 'mp3', sample_rate: 24000 },
        voice_settings: {}
    };

    console.log('[TTS] 请求火山引擎 TTS:', url, '模型:', model, '音色:', voiceId);

    let response;
    try {
        response = await axios.post(url, body, {
            headers: {
                'X-Api-Key': apiKey,
                'Content-Type': 'application/json'
            },
            // 保持原始文本，下面自行解析 JSONL / SSE 事件
            responseType: 'text',
            transformResponse: [d => d],
            timeout: 120000
        });
    } catch (err) {
        const status = err.response && err.response.status;
        const detail = err.response
            ? `HTTP ${err.response.status}: ${typeof err.response.data === 'string' ? err.response.data.slice(0, 300) : JSON.stringify(err.response.data).slice(0, 300)}`
            : (err.code || err.message);
        let hint = '';
        if (status === 401) {
            hint = '（401：API Key 无效。X-Api-Key 必须用「豆包语音 / 语音技术控制台」签发的 Key，火山方舟 ark- 前缀的推理 Key 不能用于该接口）';
        } else if (status === 403) {
            hint = '（403：账号未开通 Seed TTS 3.0，或 Key 没有该音色权限）';
        } else if (status === 404) {
            hint = '（404：音色 ID 或模型 ID 不存在）';
        }
        throw new Error(`火山引擎 TTS 请求失败: ${detail}${hint}`);
    }

    const raw = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    const buf = parseVolcengineStream(raw);
    console.log('[TTS] 火山引擎 TTS 合成完成, 字节数:', buf.length);
    return bufferToBase64(buf);
}

/**
 * 解析火山引擎 Seed TTS 3.0 的 JSONL / SSE 事件流，返回拼接后的音频字节。
 * 事件里的 audio 字段是 base64 音频片段；兼容 {audio}、{data:{audio}}、{data:"<b64>"}、
 * {payload:{audio}}、{result:{audio}} 几种结构。
 */
function parseVolcengineStream(raw) {
    const lines = String(raw || '').split(/\r?\n/);
    const chunks = [];

    for (const line of lines) {
        let s = line.trim();
        if (!s) continue;
        // 兼容 SSE 的 "data: {...}" 写法
        if (s.startsWith('data:')) s = s.slice(5).trim();
        if (!s || s === '[DONE]') continue;

        let evt;
        try {
            evt = JSON.parse(s);
        } catch (e) {
            continue;
        }

        // 错误事件：event=error 或带非 0 code
        const isErrorEvent = evt.event === 'error' || evt.event === 'Error';
        const code = evt.code !== undefined ? evt.code : evt.status_code;
        const errMsg = (evt.error && (evt.error.message || evt.error.code)) || evt.message || evt.msg;
        const hasErrorCode = code !== undefined && code !== 0 && code !== '0' && code !== '200';
        if ((isErrorEvent || hasErrorCode) && !evt.audio) {
            throw new Error(`火山引擎 TTS 返回错误: ${typeof errMsg === 'string' ? errMsg : JSON.stringify(evt).slice(0, 300)}`);
        }

        // 从多种可能的字段结构里取 base64 音频
        let audio = evt.audio;
        if (!audio && evt.data) {
            audio = typeof evt.data === 'string' ? evt.data : evt.data.audio;
        }
        if (!audio && evt.payload) audio = evt.payload.audio;
        if (!audio && evt.result) audio = evt.result.audio;

        if (typeof audio === 'string' && audio.length > 0) chunks.push(audio);
    }

    if (!chunks.length) {
        console.warn('[TTS] 火山引擎响应未解析出音频，前 300 字:', String(raw).slice(0, 300));
        throw new Error('火山引擎 TTS 未返回音频：请检查 API Key、音色 ID、模型 ID，以及账号是否已开通 Seed TTS 3.0');
    }

    // 每段都是 base64，先解码成字节再拼接，避免 base64 边界问题
    return Buffer.concat(chunks.map(c => Buffer.from(c, 'base64')));
}

/**
 * 统一入口：根据 ttsConfig.provider 分派
 */
async function synthesize(text, ttsConfig) {
    if (!text) throw new Error('合成文本为空');
    const provider = normalizeProvider(ttsConfig.provider);

    switch (provider) {
        case 'local':
            return await synthesizeLocal(text, ttsConfig);
        case 'siliconflow':
        case 'openai':
            return await synthesizeOpenAICompat(text, ttsConfig);
        case 'aliyun':
            return await synthesizeAliyun(text, ttsConfig);
        case 'volcengine':
            return await synthesizeVolcengine(text, ttsConfig);
        default:
            throw new Error(`未知 TTS provider: ${provider}`);
    }
}

module.exports = { synthesize, parseVolcengineStream };
