/**
 * AI 商品欄位提取器
 * 使用 Gemini API 從商品頁面提取結構化資料
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');
const { AI_CONFIG, FIELD_EXTRACTOR_PROMPT } = require('./config');

/**
 * 建立 Gemini 客戶端
 * @param {string} apiKey - Gemini API Key
 * @returns {GenerativeModel}
 */
function createGeminiClient(apiKey) {
    const genAI = new GoogleGenerativeAI(apiKey);
    return genAI.getGenerativeModel({
        model: AI_CONFIG.model,
        generationConfig: {
            maxOutputTokens: AI_CONFIG.maxOutputTokens,
            temperature: AI_CONFIG.temperature
        }
    });
}

/**
 * 使用 AI 提取商品欄位
 * @param {Object} options - 選項
 * @param {string} options.apiKey - Gemini API Key
 * @param {string} options.html - 商品頁 HTML
 * @param {string} options.url - 商品頁 URL
 * @param {Buffer} [options.screenshot] - 頁面截圖（可選，用於視覺輔助）
 * @returns {Promise<Object>} - 提取結果
 */
async function extractProductFields({ apiKey, html, url, screenshot }) {
    try {
        const model = createGeminiClient(apiKey);

        // 截取 HTML 的關鍵部分
        const trimmedHtml = html.substring(0, 20000);

        const parts = [
            { text: FIELD_EXTRACTOR_PROMPT },
            { text: `\n\n商品頁 URL: ${url}` },
            { text: `\n\nHTML 內容:\n${trimmedHtml}` }
        ];

        // 添加截圖輔助（如果有的話）
        if (screenshot) {
            parts.push({
                inlineData: {
                    mimeType: 'image/png',
                    data: screenshot.toString('base64')
                }
            });
        }

        const result = await model.generateContent(parts);
        const response = await result.response;
        const text = response.text();

        // 解析 JSON 回應
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('AI 回應格式錯誤');
        }

        const parsed = JSON.parse(jsonMatch[0]);

        // 標準化輸出格式
        return {
            success: true,
            product: {
                productId: parsed.productId || extractProductIdFromUrl(url),
                productName: parsed.productName || '未知商品',
                originalPrice: parsed.originalPrice || '',
                currentPrice: parsed.currentPrice || '',
                productUrl: url,
                imageUrl: ensureFullUrl(parsed.imageUrl, url),
                images: (parsed.images || []).map(img => ensureFullUrl(img, url)).filter(img => img), // 處理多張圖片
                scrapedAt: new Date().toISOString()
            }
        };

    } catch (error) {
        console.error('❌ AI 欄位提取錯誤:', error.message);
        return {
            success: false,
            product: null,
            error: error.message
        };
    }
}

/**
 * 從 URL 提取商品 ID
 * @param {string} url - 商品 URL
 * @returns {string}
 */
function extractProductIdFromUrl(url) {
    // 嘗試多種模式
    const patterns = [
        /\/Product\/Detail\/([^/?]+)/i,
        /\/product\/(\d+)/i,
        /\/item\/([^/?]+)/i,
        /\/p\/([^/?]+)/i,
        /\/products\/([^/?]+)/i,
        /[?&]id=([^&]+)/i
    ];

    for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) return match[1];
    }

    return '';
}

/**
 * 確保 URL 是完整的
 * @param {string} imageUrl - 圖片 URL
 * @param {string} pageUrl - 頁面 URL
 * @returns {string}
 */
function ensureFullUrl(imageUrl, pageUrl) {
    if (!imageUrl) return '';
    if (imageUrl.startsWith('http')) return imageUrl;

    try {
        const base = new URL(pageUrl);
        if (imageUrl.startsWith('//')) {
            return `${base.protocol}${imageUrl}`;
        }
        if (imageUrl.startsWith('/')) {
            return `${base.origin}${imageUrl}`;
        }
        return `${base.origin}/${imageUrl}`;
    } catch {
        return imageUrl;
    }
}

module.exports = {
    extractProductFields
};
