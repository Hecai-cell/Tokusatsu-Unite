// asr.js - 语音识别（ASR）：常驻采集 + 按键切片上传
// 架构参考 D:\my-neuro\live-2d\js\voice\asr-processor.js（仅参考协议与架构，代码独立实现）：
//   1. 麦克风常驻采集：AudioContext + AudioWorklet 持续把采样写入滑动缓冲（30s）
//   2. 按键说话（PTT）：开始=在缓冲上标记起点；结束=切出片段（含1s预录）→ WAV → 上传 FunASR
//
// 运行位置：独立的隐藏窗口（main/windows.js createAsrWindow），不放在壁纸/覆盖层窗口里。
// 原因：在透明/桌面层窗口里创建音频采集会让渲染进程崩溃（0xC0000005），
//       而壁纸窗口是全屏交互窗口，渲染进程一死整屏就点不动；
//       隔离到隐藏窗口后，即使采集进程异常，也只是语音不可用，画面和桌面不受影响。
//
// 采集节点用 AudioWorklet（ScriptProcessorNode 已废弃，且在主线程回调，容易受节流/崩溃影响）；
// 不支持时自动回退到 ScriptProcessor。

const SAMPLE_RATE = 16000;
const WINDOW_SIZE = 4096;
const MIN_RECORD_SECONDS = 0.5;   // 短于 0.5s 的录音视为误触丢弃
const MAX_BUFFER_SECONDS = 30;     // 滑动缓冲上限（超出丢弃最旧的）
const PRE_RECORD_SECONDS = 1;      // 录音起点向前预录 1s，避免开口第一个字被截掉

// AudioWorklet 处理器源码（用 Blob URL 加载，避免 file:// 下 addModule 的跨域限制）
const WORKLET_NAME = 'asr-capture';
const WORKLET_CODE = `
class AsrCaptureProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.blockSize = ${WINDOW_SIZE};
        this.buf = new Float32Array(this.blockSize);
        this.len = 0;
    }
    process(inputs) {
        const input = inputs[0];
        if (!input || !input[0]) return true;
        const ch = input[0];
        for (let i = 0; i < ch.length; i++) {
            this.buf[this.len++] = ch[i];
            if (this.len >= this.blockSize) {
                this.port.postMessage(this.buf.slice(0));
                this.len = 0;
            }
        }
        return true;
    }
}
registerProcessor('${WORKLET_NAME}', AsrCaptureProcessor);
`;

class AsrController {
    /**
     * @param {Object} opts
     * @param {string} opts.asrUrl   识别接口地址（http://127.0.0.1:1000/v1/upload_audio）
     * @param {string} opts.language 语言（auto / zh / ja / en）
     */
    constructor(opts = {}) {
        this.asrUrl = opts.asrUrl || 'http://127.0.0.1:1000/v1/upload_audio';
        this.language = opts.language || 'auto';

        // 常驻采集状态
        this.mediaStream = null;
        this.audioContext = null;
        this.workletNode = null;
        this.scriptNode = null;      // AudioWorklet 不可用时的回退
        this.sourceNode = null;
        this.silentGain = null;
        this.initialized = false;
        this.initError = null;

        // 滑动缓冲：Float32 采样片段
        this.continuousBuffer = [];
        this.bufferSampleCount = 0;

        // PTT 录音标记（只是在缓冲上记录起点，不涉及设备开关）
        this.isRecording = false;
        this.recordingStartIndex = 0;

        // 静音统计（诊断用：全静音说明系统选错麦克风设备）
        this._lastLogCount = 0;
        this._nonZeroSamples = 0;
    }

    updateConfig(opts = {}) {
        if (opts.asrUrl) this.asrUrl = opts.asrUrl;
        if (opts.language) this.language = opts.language;
    }

    /**
     * 初始化常驻采集：获取麦克风并持续写入缓冲。
     */
    async initialize() {
        if (this.initialized) return true;

        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    sampleRate: SAMPLE_RATE,
                    echoCancellation: true,
                    noiseSuppression: true
                }
            });
        } catch (e) {
            this.initError = e;
            console.error('[ASR] 获取麦克风失败:', e.name, e.message);
            throw e; // 交由上层分类提示（权限/无设备/被占用）
        }

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioContext = new AudioCtx({ sampleRate: SAMPLE_RATE });

        if (this.audioContext.state === 'suspended') {
            try { await this.audioContext.resume(); } catch (e) { /* 下方校验 */ }
        }
        if (this.audioContext.state !== 'running') {
            this._teardown();
            throw new Error('音频上下文未运行(' + this.audioContext.state + ')');
        }

        this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);

        // 输出端接 0 增益节点再进 destination：既保证音频图被驱动，又不把麦克风声音回放到扬声器
        this.silentGain = this.audioContext.createGain();
        this.silentGain.gain.value = 0;
        this.silentGain.connect(this.audioContext.destination);

        let nodeMode = '';
        if (this.audioContext.audioWorklet && typeof AudioWorkletNode === 'function') {
            try {
                const url = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'application/javascript' }));
                await this.audioContext.audioWorklet.addModule(url);
                URL.revokeObjectURL(url);
                this.workletNode = new AudioWorkletNode(this.audioContext, WORKLET_NAME, {
                    numberOfInputs: 1,
                    numberOfOutputs: 1,
                    outputChannelCount: [1]
                });
                this.workletNode.port.onmessage = (e) => this._ingest(e.data);
                this.sourceNode.connect(this.workletNode);
                this.workletNode.connect(this.silentGain);
                nodeMode = 'AudioWorklet';
            } catch (e) {
                console.warn('[ASR] AudioWorklet 不可用，回退 ScriptProcessor:', e && e.message);
                this.workletNode = null;
            }
        }

        if (!this.workletNode) {
            this.scriptNode = this.audioContext.createScriptProcessor(WINDOW_SIZE, 1, 1);
            this.scriptNode.onaudioprocess = (e) => this._ingest(new Float32Array(e.inputBuffer.getChannelData(0)));
            this.sourceNode.connect(this.scriptNode);
            this.scriptNode.connect(this.silentGain);
            nodeMode = 'ScriptProcessor';
        }

        this.initialized = true;
        this.initError = null;
        console.log('[ASR] 常驻采集已启动 (' + nodeMode + ', audioContext: ' + this.audioContext.state + ')');
        return true;
    }

    /** 采集到一块 PCM：写入滑动缓冲 + 静音统计 + 缓冲裁剪 */
    _ingest(chunk) {
        this.continuousBuffer.push(chunk);
        this.bufferSampleCount += chunk.length;

        for (let i = 0; i < chunk.length; i += 16) {
            if (Math.abs(chunk[i]) > 0.01) { this._nonZeroSamples++; }
        }

        if (this.bufferSampleCount > SAMPLE_RATE * MAX_BUFFER_SECONDS && !this.isRecording) {
            this._trimBuffer(this.bufferSampleCount - SAMPLE_RATE * MAX_BUFFER_SECONDS);
        }

        // 每 5 秒打印一次采集健康状态，便于排查「没反应」类问题
        if (this.bufferSampleCount - this._lastLogCount >= SAMPLE_RATE * 5) {
            const sec = (this.bufferSampleCount / SAMPLE_RATE).toFixed(0);
            console.log(`[ASR] 常驻采集中: 缓冲 ${sec}s, 音量活动 ${this._nonZeroSamples > 0 ? '正常' : '静音(检查麦克风设备)'}`);
            this._lastLogCount = this.bufferSampleCount;
            this._nonZeroSamples = 0;
        }
    }

    /** 裁剪缓冲头部指定采样数 */
    _trimBuffer(discardCount) {
        let remaining = discardCount;
        while (remaining > 0 && this.continuousBuffer.length > 0) {
            const chunk = this.continuousBuffer[0];
            if (chunk.length <= remaining) {
                this.continuousBuffer.shift();
                this.bufferSampleCount -= chunk.length;
                remaining -= chunk.length;
            } else {
                this.continuousBuffer[0] = chunk.slice(remaining);
                this.bufferSampleCount -= remaining;
                remaining = 0;
            }
        }
    }

    /**
     * PTT 开始：仅在缓冲上标记起点（麦克风早已在采集，瞬时完成）
     */
    startRecording() {
        if (!this.initialized) {
            throw this.initError || new Error('音频采集未初始化');
        }
        if (this.audioContext.state !== 'running') {
            this.audioContext.resume();
        }
        this.isRecording = true;
        this.recordingStartIndex = this.bufferSampleCount;
        console.log('[ASR] 录音标记开始（常驻缓冲 ' + (this.bufferSampleCount / SAMPLE_RATE).toFixed(1) + 's）');
    }

    /**
     * PTT 结束：切出片段 → WAV → 上传识别
     * @returns {Promise<{text:string|null, error?:string, tooShort?:boolean}>}
     */
    async stopAndRecognize() {
        if (!this.isRecording) return { text: null };
        this.isRecording = false;

        const endIndex = this.bufferSampleCount;
        const startIndex = Math.max(0, this.recordingStartIndex - SAMPLE_RATE * PRE_RECORD_SECONDS);
        const samples = this._extractRange(startIndex, endIndex);
        this._trimBuffer(Math.max(0, endIndex - SAMPLE_RATE * PRE_RECORD_SECONDS));

        if (samples.length < SAMPLE_RATE * MIN_RECORD_SECONDS) {
            return { text: null, tooShort: true };
        }

        const wavBlob = this._float32ToWav(samples);
        return await this._upload(wavBlob);
    }

    /** 从滑动缓冲提取指定采样范围 */
    _extractRange(start, end) {
        const out = new Float32Array(end - start);
        let filled = 0;
        let scanned = 0;
        for (const chunk of this.continuousBuffer) {
            const chunkEnd = scanned + chunk.length;
            if (chunkEnd <= start) { scanned = chunkEnd; continue; }
            const from = Math.max(start, scanned) - scanned;
            const to = Math.min(end, chunkEnd) - scanned;
            if (to > from) {
                out.set(chunk.subarray(from, to), filled);
                filled += to - from;
            }
            scanned = chunkEnd;
            if (scanned >= end) break;
        }
        return filled === out.length ? out : out.subarray(0, filled);
    }

    /** 放弃录音（不识别） */
    cancel() {
        if (!this.isRecording) return;
        this.isRecording = false;
        this._trimBuffer(Math.max(0, this.bufferSampleCount - SAMPLE_RATE * PRE_RECORD_SECONDS));
        console.log('[ASR] 录音已取消');
    }

    /** 上传 WAV 到 ASR 服务 */
    async _upload(wavBlob) {
        try {
            const formData = new FormData();
            formData.append('file', wavBlob, 'recording.wav');
            formData.append('language', this.language);

            const response = await fetch(this.asrUrl, {
                method: 'POST',
                headers: { 'X-Language': this.language },
                body: formData
            });

            if (!response.ok) {
                const detail = await response.text().catch(() => '');
                return { text: null, error: `ASR HTTP ${response.status}` + (detail ? `: ${detail.slice(0, 120)}` : '') };
            }

            const result = await response.json();
            const text = (result.text || '').trim();
            return { text: text || null };
        } catch (e) {
            return { text: null, error: `识别失败: ${e.message}` };
        }
    }

    /** Float32 采样 → 16bit PCM WAV Blob */
    _float32ToWav(samples) {
        const buffer = new ArrayBuffer(44 + samples.length * 2);
        const view = new DataView(buffer);

        const writeStr = (offset, str) => {
            for (let i = 0; i < str.length; i++) {
                view.setUint8(offset + i, str.charCodeAt(i));
            }
        };

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + samples.length * 2, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);           // fmt 块大小（缺失会导致服务端无法解析 WAV）
        view.setUint16(20, 1, true);            // PCM
        view.setUint16(22, 1, true);            // 单声道
        view.setUint32(24, SAMPLE_RATE, true);
        view.setUint32(28, SAMPLE_RATE * 2, true); // byte rate
        view.setUint16(32, 2, true);            // block align
        view.setUint16(34, 16, true);           // 16 bit
        writeStr(36, 'data');
        view.setUint32(40, samples.length * 2, true);

        let offset = 44;
        for (let i = 0; i < samples.length; i++, offset += 2) {
            const s = Math.max(-1, Math.min(1, samples[i]));
            view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        }

        return new Blob([buffer], { type: 'audio/wav' });
    }

    /** 释放常驻采集 */
    _teardown() {
        try {
            if (this.workletNode) {
                this.workletNode.port.onmessage = null;
                this.workletNode.disconnect();
            }
            if (this.scriptNode) {
                this.scriptNode.onaudioprocess = null;
                this.scriptNode.disconnect();
            }
            if (this.sourceNode) this.sourceNode.disconnect();
            if (this.silentGain) this.silentGain.disconnect();
            if (this.audioContext) this.audioContext.close();
            if (this.mediaStream) this.mediaStream.getTracks().forEach(t => t.stop());
        } catch (e) { /* 忽略 */ }
        this.workletNode = null;
        this.scriptNode = null;
        this.sourceNode = null;
        this.silentGain = null;
        this.audioContext = null;
        this.mediaStream = null;
        this.continuousBuffer = [];
        this.bufferSampleCount = 0;
        this.initialized = false;
    }
}

window.AsrController = AsrController;
