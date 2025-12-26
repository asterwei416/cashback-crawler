/**
 * 智慧型 URL 分析器
 * 自動識別網站結構，找出商品分類頁面
 */

const { getPage } = require('./browser');
const cheerio = require('cheerio');

// 已知的商品分類/列表 URL 模式（支援多種電商平台）
const CATEGORY_PATTERNS = [
    // 永豐商店
    /\/Product\/Index\/\d+/i,
    // 通用電商模式
    /\/category\//i,
    /\/categories\//i,
    /\/products?\//i,
    /\/shop\//i,
    /\/catalog\//i,
    /\/collection/i,
    /\/collections\//i,
    // Shopify
    /\/collections\/[^\/]+$/i,
    // WooCommerce
    /\/product-category\//i,
    /\/shop\/[^\/]+$/i,
    // Magento
    /\/catalog\/category\//i,
    // 蝦皮、Momo 等台灣電商
    /\/mall\//i,
    /\/store\//i,
    /\/brand\//i,
    // 一頁式商店（台灣電商常見）
    /\/onePage\/\d+/i,
    /\/landing\//i,
    /\/lp\//i,
    /\/campaign\//i,
    // 通用列表頁
    /\/list\//i,
    /\/listing/i,
    /\/(c|cat|goods|items)\/[^\/]+/i
];

// 排除的 URL 模式（非商品分類）
const EXCLUDE_PATTERNS = [
    /\/Member\//i,
    /\/Order\//i,
    /\/Cart\//i,
    /\/Login/i,
    /\/Register/i,
    /\/Account/i,
    /\/Search/i,
    /\/checkout/i,
    /\/wishlist/i,
    /\/compare/i,
    /\/Detail\//i,
    /\/product\/[a-zA-Z0-9-]+$/i,  // 單一商品頁
    /\.(jpg|jpeg|png|gif|css|js|pdf|svg|ico|woff|ttf)$/i,
    /^(javascript|mailto|tel):/i,
    /#$/  // 空錨點
];

/**
 * 分析 URL 類型
 * @param {string} url - 輸入的 URL
 * @returns {Promise<Object>} - 分析結果
 */
async function analyzeUrl(url) {
    const result = {
        inputUrl: url,
        urlType: 'unknown',
        categoryUrls: [],
        suggestedAction: null,
        message: ''
    };

    try {
        // 先判斷 URL 類型
        if (isCategoryUrl(url)) {
            result.urlType = 'category';
            result.categoryUrls = [url];
            result.suggestedAction = 'scrape_directly';
            result.message = '這是商品分類頁面，可直接開始抓取';
            return result;
        }

        if (isProductDetailUrl(url)) {
            result.urlType = 'product';
            result.suggestedAction = 'single_product';
            result.message = '這是單一商品頁面，將只抓取此商品';
            return result;
        }

        // 可能是首頁或其他頁面，需要掃描內部連結
        result.urlType = 'homepage';
        const categories = await scanForCategories(url);

        if (categories.length > 0) {
            result.categoryUrls = categories;
            result.suggestedAction = 'select_category';
            result.message = `找到 ${categories.length} 個商品分類，請選擇要抓取的分類`;
        } else {
            result.suggestedAction = 'manual_input';
            result.message = '未找到明確的商品分類，請手動輸入分類頁面 URL';
        }

        return result;

    } catch (error) {
        console.error('URL 分析錯誤:', error);
        result.message = `分析失敗: ${error.message}`;
        return result;
    }
}

/**
 * 掃描頁面尋找商品分類連結
 */
async function scanForCategories(url) {
    const page = await getPage();
    const categories = [];

    try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

        const html = await page.content();
        const $ = cheerio.load(html);

        // 收集所有連結
        const links = new Map(); // 使用 Map 避免重複並保存名稱

        $('a[href]').each((_, elem) => {
            const $elem = $(elem);
            let href = $elem.attr('href');
            const text = $elem.text().trim();

            if (!href) return;

            // 轉換為完整 URL
            if (href.startsWith('/')) {
                const baseUrl = new URL(url);
                href = `${baseUrl.protocol}//${baseUrl.host}${href}`;
            } else if (!href.startsWith('http')) {
                return; // 跳過非 HTTP 連結
            }

            // 檢查是否匹配分類模式
            const isCategory = CATEGORY_PATTERNS.some(pattern => pattern.test(href));
            const isExcluded = EXCLUDE_PATTERNS.some(pattern => pattern.test(href));

            if (isCategory && !isExcluded) {
                // 清理 URL（移除查詢參數）
                const cleanUrl = href.split('?')[0];

                if (!links.has(cleanUrl)) {
                    links.set(cleanUrl, {
                        url: cleanUrl,
                        name: text || extractCategoryName(cleanUrl),
                        fullUrl: href
                    });
                }
            }
        });

        // 轉換為陣列並排序
        categories.push(...Array.from(links.values()));

        console.log(`🔍 掃描到 ${categories.length} 個分類連結`);

    } catch (error) {
        console.error('掃描分類錯誤:', error);
    } finally {
        await page.context().close();
    }

    return categories;
}

/**
 * 判斷是否為分類頁 URL
 */
function isCategoryUrl(url) {
    return CATEGORY_PATTERNS.some(pattern => pattern.test(url)) &&
        !EXCLUDE_PATTERNS.some(pattern => pattern.test(url));
}

/**
 * 判斷是否為商品詳情頁 URL
 */
function isProductDetailUrl(url) {
    return /\/Product\/Detail\//i.test(url) ||
        /\/product\/\d+$/i.test(url) ||
        /\/item\//i.test(url);
}

/**
 * 從 URL 提取分類名稱
 */
function extractCategoryName(url) {
    try {
        const urlObj = new URL(url);
        const pathParts = urlObj.pathname.split('/').filter(Boolean);

        // 取最後一個有意義的路徑部分
        for (let i = pathParts.length - 1; i >= 0; i--) {
            const part = pathParts[i];
            if (!/^\d+$/.test(part) && part !== 'Index') {
                return decodeURIComponent(part);
            }
        }

        return '未命名分類';
    } catch {
        return '未命名分類';
    }
}

module.exports = {
    analyzeUrl,
    scanForCategories,
    isCategoryUrl,
    isProductDetailUrl
};
