// core/web-search.js - 网络搜索（免费多源：DuckDuckGo HTML / Lite + Bing，无需 API key）
const axios = require('axios');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

/** 从 DDG 重定向链接里解出真实 URL */
function decodeDdgUrl(href) {
    if (!href) return '';
    try {
        const url = new URL(href, 'https://html.duckduckgo.com');
        const uddg = url.searchParams.get('uddg');
        if (uddg) return decodeURIComponent(uddg);
        return url.href;
    } catch (e) {
        return href;
    }
}

function stripHtml(s) {
    return (s || '')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&#x2F;/g, '/')
        .trim();
}

/** 解析 DuckDuckGo HTML 版结果 */
function parseDdgHtml(html) {
    const results = [];
    const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRe = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    const snippets = [];
    let m;
    while ((m = snippetRe.exec(html)) !== null) snippets.push(stripHtml(m[1]));
    let i = 0;
    while ((m = linkRe.exec(html)) !== null) {
        const title = stripHtml(m[2]);
        const url = decodeDdgUrl(m[1]);
        if (!title) continue;
        results.push({ title, url, snippet: snippets[i] || '' });
        i++;
    }
    return results;
}

/** 解析 DuckDuckGo Lite 版结果（更轻量） */
function parseDdgLite(html) {
    const results = [];
    const linkRe = /<a[^>]+class="[^"]*result-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRe = /<td[^>]+class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/g;
    const snippets = [];
    let m;
    while ((m = snippetRe.exec(html)) !== null) snippets.push(stripHtml(m[1]));
    let i = 0;
    while ((m = linkRe.exec(html)) !== null) {
        const title = stripHtml(m[2]);
        const url = decodeDdgUrl(m[1]);
        if (!title) continue;
        results.push({ title, url, snippet: snippets[i] || '' });
        i++;
    }
    return results;
}

/** 解析 Bing 结果 */
function parseBing(html) {
    const results = [];
    const itemRe = /<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = itemRe.exec(html)) !== null) {
        const block = m[1];
        const linkMatch = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
        if (!linkMatch) continue;
        const snippetMatch = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block);
        results.push({
            title: stripHtml(linkMatch[2]),
            url: linkMatch[1],
            snippet: snippetMatch ? stripHtml(snippetMatch[1]) : ''
        });
    }
    return results;
}

async function fetchDdgHtml(q) {
    const response = await axios.post(
        'https://html.duckduckgo.com/html/',
        `q=${encodeURIComponent(q)}`,
        {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
            timeout: 12000,
            maxRedirects: 5
        }
    );
    return parseDdgHtml(response.data);
}

async function fetchDdgLite(q) {
    const response = await axios.post(
        'https://lite.duckduckgo.com/lite/',
        `q=${encodeURIComponent(q)}`,
        {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
            timeout: 12000,
            maxRedirects: 5
        }
    );
    return parseDdgLite(response.data);
}

async function fetchBing(q) {
    const response = await axios.get(
        'https://cn.bing.com/search',
        {
            params: { q, setlang: 'zh-hans' },
            headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'zh-CN,zh;q=0.9' },
            timeout: 12000,
            maxRedirects: 5
        }
    );
    return parseBing(response.data);
}

/**
 * 搜索并返回结构化结果
 * 多源 + 重试：DuckDuckGo HTML → Lite → Bing，任一命中即返回，避免单源超时导致搜索不可用。
 * @returns {Promise<{success:boolean, results:Array<{title,url,snippet}>, source?:string, error?:string}>}
 */
async function search(query, max = 5) {
    const q = (query || '').trim();
    if (!q) return { success: false, error: '搜索关键词为空', results: [] };

    const sources = [
        { name: 'DuckDuckGo HTML', fetch: fetchDdgHtml },
        { name: 'DuckDuckGo Lite', fetch: fetchDdgLite },
        { name: 'Bing', fetch: fetchBing }
    ];

    const errors = [];
    for (const source of sources) {
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                const results = await source.fetch(q);
                if (results.length > 0) {
                    console.log(`[WebSearch] ${source.name} 命中 ${results.length} 条`);
                    return { success: true, results: results.slice(0, max), source: source.name };
                }
                errors.push(`${source.name} 第${attempt}次无结果`);
            } catch (e) {
                errors.push(`${source.name} 第${attempt}次: ${e.code || e.message}`);
            }
            if (attempt < 2) await new Promise(r => setTimeout(r, 600 * attempt));
        }
    }

    console.warn('[WebSearch] 全部源失败:', errors.join(' | '));
    return {
        success: false,
        error: '搜索暂不可用（' + errors.join('；') + '）。可能被限流或网络波动，稍后重试。',
        results: []
    };
}

module.exports = { search };
