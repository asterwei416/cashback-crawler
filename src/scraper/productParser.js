/**
 * 商品詳情頁面解析模組
 * 從商品頁面提取詳細資訊
 */

const { getPage } = require('./browser');
const cheerio = require('cheerio');

/**
 * 抓取單一商品詳情
 * @param {string} productUrl - 商品頁面 URL
 * @returns {Promise<Object|null>} - 商品資訊物件
 */
async function scrapeProduct(productUrl) {
    const page = await getPage();

    try {
        await page.goto(productUrl, { waitUntil: 'networkidle' });

        // 等待頁面主要內容加載
        await page.waitForSelector('body', { timeout: 10000 });

        const html = await page.content();
        const $ = cheerio.load(html);

        // 從 URL 提取商品 ID
        const productId = extractProductId(productUrl);

        // 提取商品名稱
        const productName = extractProductName($);

        // 提取價格資訊
        const { originalPrice, currentPrice } = extractPrices($);

        // 提取商品圖片（多張）
        const images = extractProductImages($, productUrl);
        // 保留第一張作為主要圖片，供前端顯示和相容性使用
        const imageUrl = images.length > 0 ? images[0] : '';

        const product = {
            productId,
            productName,
            originalPrice,
            currentPrice,
            productUrl,
            imageUrl,
            images, // 新增：所有圖片陣列
            scrapedAt: new Date().toISOString()
        };

        console.log(`✅ ${productName.substring(0, 30)}...`);

        return product;

    } catch (error) {
        console.error(`❌ 抓取失敗: ${productUrl}`, error.message);
        return null;
    } finally {
        await page.context().close();
    }
}

/**
 * 從 URL 提取商品 ID
 */
function extractProductId(url) {
    // 嘗試多種模式
    const patterns = [
        /\/Product\/Detail\/([^/?]+)/i,
        /\/products\/([^/?]+)/i,
        /\/product\/([^/?]+)/i,
        /\/item\/([^/?]+)/i,
        /\/p\/([^/?]+)/i,
        /[?&]id=([^&]+)/i
    ];

    for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) return match[1];
    }

    return '';
}

/**
 * 提取商品名稱
 */
function extractProductName($) {
    // 嘗試多種選擇器
    const selectors = [
        'meta[property="og:title"]',
        'h1',
        '.product-title',
        '.product-name',
        'title'
    ];

    for (const selector of selectors) {
        if (selector.startsWith('meta')) {
            const content = $(selector).attr('content');
            if (content && content.trim()) {
                return content.trim();
            }
        } else {
            const text = $(selector).first().text();
            if (text && text.trim()) {
                return text.trim();
            }
        }
    }

    return '未知商品';
}

/**
 * 提取價格資訊
 */
function extractPrices($) {
    let originalPrice = '';
    let currentPrice = '';

    // 嘗試尋找價格相關元素
    // 永豐商店的價格通常在特定的區域
    const priceSelectors = [
        '.price',
        '.product-price',
        '.sale-price',
        '.current-price',
        '[class*="price"]',
        'span:contains("$")',
        'div:contains("$")'
    ];

    // 使用正則表達式匹配價格模式
    const pricePattern = /\$?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)/g;

    // 搜尋頁面中的價格
    const bodyText = $('body').text();
    const prices = [];
    let match;

    while ((match = pricePattern.exec(bodyText)) !== null) {
        const price = match[1].replace(/,/g, '');
        const numPrice = parseFloat(price);
        if (numPrice > 0 && numPrice < 100000) { // 合理價格範圍
            prices.push(numPrice);
        }
    }

    // 去重並排序
    const uniquePrices = [...new Set(prices)].sort((a, b) => b - a);

    if (uniquePrices.length >= 2) {
        // 假設較高的是原價，較低的是售價
        originalPrice = `$${uniquePrices[0]}`;
        currentPrice = `$${uniquePrices[1]}`;
    } else if (uniquePrices.length === 1) {
        currentPrice = `$${uniquePrices[0]}`;
        originalPrice = currentPrice; // 沒有原價則相同
    }

    return { originalPrice, currentPrice };
}

/**
 * 提取商品圖片 URL（多張支援）
 * 支援懶加載、WooCommerce、多種圖片屬性、相簿
 * @param {CheerioAPI} $ - Cheerio 實例
 * @param {string} pageUrl - 頁面 URL（用於構建完整 URL）
 * @returns {string[]} - 圖片 URL 陣列
 */
function extractProductImages($, pageUrl) {
    // 從 pageUrl 提取 origin
    let origin = '';
    try {
        origin = new URL(pageUrl).origin;
    } catch {
        origin = '';
    }

    /**
     * 將相對路徑轉換為完整 URL
     */
    const toFullUrl = (url) => {
        if (!url || url.trim() === '') return '';
        url = url.trim();
        // 移除 query string 避免重複 (例如 ?v=123)
        // 但有些圖片服務需要 query string，這裡先保守保留，僅移除不必要的
        if (url.startsWith('http')) return url;
        if (url.startsWith('//')) return 'https:' + url;
        if (url.startsWith('/')) return origin + url;
        return origin + '/' + url;
    };

    /**
     * 從元素中提取圖片 URL（支援多種屬性）
     */
    const getImageFromElement = (el) => {
        const $el = $(el);
        // 優先順序：data-large > data-zoom > data-src > src
        // 許多電商網站在 data-large 或 data-zoom 存放高解析度原圖
        const attrs = ['data-large', 'data-zoom', 'data-zoom-image', 'data-src', 'data-lazy', 'data-original', 'data-lazy-src', 'src'];

        for (const attr of attrs) {
            let val = $el.attr(attr);
            if (val && !val.includes('placeholder') && !val.includes('loading') && !val.includes('data:image')) {
                return toFullUrl(val);
            }
        }

        // 嘗試 srcset（取最後一個/最大的 URL）
        const srcset = $el.attr('srcset');
        if (srcset) {
            const sources = srcset.split(',');
            // 通常最後一個是解析度最高的
            const lastSource = sources[sources.length - 1].trim().split(' ')[0];
            if (lastSource) return toFullUrl(lastSource);
        }

        return '';
    };

    const foundImages = new Set();
    const addImage = (url) => {
        if (url && !foundImages.has(url)) {
            // 過濾非商品圖
            const lower = url.toLowerCase();
            if (lower.includes('icon') || lower.includes('logo') || lower.includes('payment') || lower.includes('avatar')) return;
            foundImages.add(url);
        }
    };

    // 1. 優先使用 OG 標籤 (通常是主圖)
    const ogImage = $('meta[property="og:image"]').attr('content');
    if (ogImage) {
        addImage(toFullUrl(ogImage));
    }

    // 2. 尋找相簿/縮圖區域 (Gallery / Thumbnails)
    const gallerySelectors = [
        // 通用/常見框架
        '.product-gallery img',
        '.woocommerce-product-gallery__image img',
        '.thumbnails img',
        '.product-images img',
        '.images img',
        '.swiper-slide img',
        '.slick-slide img',
        '.owl-item img',
        '[data-gallery] img',
        '#gallery img',

        // 特定平台模式
        '.product-media img', // Shopify
        '.media-gallery-carousel img',
        '.product__media img'
    ];

    for (const selector of gallerySelectors) {
        $(selector).each((_, el) => {
            const url = getImageFromElement(el);
            addImage(url);
        });
    }

    // 3. 如果相簿沒找到太多圖片，嘗試 WooCommerce / 通用主圖區域
    if (foundImages.size < 2) {
        const mainImageSelectors = [
            '.woocommerce-main-image img',
            '.single-product-image img',
            '.wp-post-image',
            '.product_image img',
            '.main-image img',
            '.product-image img'
        ];

        for (const selector of mainImageSelectors) {
            $(selector).each((_, el) => {
                const url = getImageFromElement(el);
                addImage(url);
            });
        }
    }

    // 4. 最後手段：如果還是沒找到，找頁面上所有大圖
    if (foundImages.size === 0) {
        const allImages = $('img');
        for (let i = 0; i < allImages.length && i < 20; i++) {
            const el = allImages.eq(i);
            const width = parseInt(el.attr('width'), 10) || 0;
            const height = parseInt(el.attr('height'), 10) || 0;

            // 跳過確定是小圖的
            if (width > 0 && width < 200) continue;
            if (height > 0 && height < 200) continue;

            const url = getImageFromElement(el);
            addImage(url);
        }
    }

    return Array.from(foundImages);
}

module.exports = {
    scrapeProduct
};
