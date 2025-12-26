/**
 * 一頁式商店解析模組
 * 專門處理將所有商品呈現在同一頁面的電商平台
 * 直接從 DOM 提取商品資訊，而非依賴商品連結
 */

const cheerio = require('cheerio');

// 支援的一頁式商店選擇器配置
const SINGLE_PAGE_SHOP_CONFIGS = {
    // YouBuy 平台
    youbuy: {
        hostPattern: /youbuy\.tw$/i,
        selectors: {
            container: '.shopComponent',
            name: '.custom-card-text__name',
            price: '.custom-card-text__price',
            image: 'img',
            button: '.product-shopping-foot'
        }
    },
    // 通用一頁式商店（fallback）
    generic: {
        hostPattern: /.*/,
        selectors: {
            container: '[class*="product-card"], [class*="product-item"], [class*="goods-item"]',
            name: '[class*="product-name"], [class*="title"], h3, h4',
            price: '[class*="price"], [class*="cost"]',
            image: 'img',
            button: 'button, [class*="add-cart"], [class*="buy"]'
        }
    }
};

/**
 * 偵測頁面是否為一頁式商店
 * @param {string} url - 頁面 URL
 * @param {string} html - 頁面 HTML 內容
 * @returns {{ isOnePageShop: boolean, shopType: string | null }}
 */
function detectSinglePageShop(url, html) {
    const $ = cheerio.load(html);
    const hostname = new URL(url).hostname;

    // 檢查是否匹配已知的一頁式商店平台
    for (const [shopType, config] of Object.entries(SINGLE_PAGE_SHOP_CONFIGS)) {
        if (shopType === 'generic') continue; // 跳過通用配置

        if (config.hostPattern.test(hostname)) {
            const containers = $(config.selectors.container);
            if (containers.length > 0) {
                return { isOnePageShop: true, shopType };
            }
        }
    }

    // 檢查是否存在通用的商品容器
    const genericConfig = SINGLE_PAGE_SHOP_CONFIGS.generic;
    const genericContainers = $(genericConfig.selectors.container);
    if (genericContainers.length >= 3) {
        return { isOnePageShop: true, shopType: 'generic' };
    }

    return { isOnePageShop: false, shopType: null };
}

/**
 * 從一頁式商店頁面提取商品資訊
 * @param {string} html - 頁面 HTML 內容
 * @param {string} shopType - 商店類型
 * @param {string} baseUrl - 頁面基礎 URL
 * @returns {Array<{ name: string, price: string, image: string, index: number }>}
 */
function extractProductsFromSinglePage(html, shopType, baseUrl) {
    const $ = cheerio.load(html);
    const config = SINGLE_PAGE_SHOP_CONFIGS[shopType] || SINGLE_PAGE_SHOP_CONFIGS.generic;
    const products = [];

    const containers = $(config.selectors.container);
    console.log(`🔍 一頁式商店偵測：找到 ${containers.length} 個商品容器 (${shopType})`);

    containers.each((index, elem) => {
        const $elem = $(elem);

        // 提取商品名稱
        const nameElem = $elem.find(config.selectors.name).first();
        const name = nameElem.text().trim();

        // 提取價格
        const priceElem = $elem.find(config.selectors.price).first();
        const price = priceElem.text().trim();

        // 提取圖片
        const imgElem = $elem.find(config.selectors.image).first();
        let image = imgElem.attr('src') || imgElem.attr('data-src') || '';

        // 確保圖片 URL 完整
        if (image && !image.startsWith('http')) {
            const origin = new URL(baseUrl).origin;
            image = image.startsWith('/') ? origin + image : origin + '/' + image;
        }

        // 只有有名稱或價格的才算有效商品
        if (name || price) {
            products.push({
                name: name || `商品 ${index + 1}`,
                price: price || '未標示',
                image,
                index,
                // 為一頁式商品生成虛擬 URL（用於識別）
                virtualUrl: `${baseUrl}#product-${index}`
            });
        }
    });

    console.log(`📦 成功提取 ${products.length} 個商品`);
    return products;
}

/**
 * 從 Playwright 頁面直接提取商品（用於動態載入的頁面）
 * @param {import('playwright').Page} page - Playwright 頁面物件
 * @param {string} shopType - 商店類型
 * @returns {Promise<Array>}
 */
async function extractProductsFromPage(page, shopType) {
    const config = SINGLE_PAGE_SHOP_CONFIGS[shopType] || SINGLE_PAGE_SHOP_CONFIGS.generic;
    const baseUrl = page.url();

    const products = await page.evaluate((selectors) => {
        const containers = document.querySelectorAll(selectors.container);
        const results = [];

        containers.forEach((elem, index) => {
            const nameElem = elem.querySelector(selectors.name);
            const priceElem = elem.querySelector(selectors.price);
            const imgElem = elem.querySelector(selectors.image);

            const name = nameElem ? nameElem.textContent.trim() : '';
            const price = priceElem ? priceElem.textContent.trim() : '';
            const image = imgElem ? (imgElem.src || imgElem.dataset.src || '') : '';

            if (name || price) {
                results.push({ name, price, image, index });
            }
        });

        return results;
    }, config.selectors);

    // 補充虛擬 URL
    return products.map(p => ({
        ...p,
        name: p.name || `商品 ${p.index + 1}`,
        price: p.price || '未標示',
        virtualUrl: `${baseUrl}#product-${p.index}`
    }));
}

module.exports = {
    SINGLE_PAGE_SHOP_CONFIGS,
    detectSinglePageShop,
    extractProductsFromSinglePage,
    extractProductsFromPage
};
