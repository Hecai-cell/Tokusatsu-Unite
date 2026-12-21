// core/index.js - AI 链路（core）统一导出
// 本目录为纯逻辑层：不 import 任何 Electron API，可独立于桌面壳运行/测试，
// 未来做 DSH 插件或 MCP server 时可直接复用。
module.exports = {
    LLMClient: require('./llm-client').LLMClient,
    MemoryStore: require('./memory-store').MemoryStore,
    MemoryExtractor: require('./memory-extractor').MemoryExtractor,
    ContextCompressor: require('./context-compressor').ContextCompressor,
    MoodEngine: require('./mood-engine').MoodEngine,
    Schedule: require('./schedule').Schedule,
    webSearch: require('./web-search').search,
    AIOrchestrator: require('./ai-orchestrator').AIOrchestrator
};
