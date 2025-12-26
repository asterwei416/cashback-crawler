/**
 * 分類頁面解析模組
 * 從商品分類頁面提取所有商品連結
 * 支援多種電商平台格式
 */

const { getPage } = require('./browser');
const cheerio = require('cheerio');
const { detectSinglePageShop, extractProductsFromPage } = require('./singlePageShopParser');

// 商品連結的匹配模式（支援多種電商平台）
const PRODUCT_LINK_PATTERNS = [
    /\/Product\/Detail\//i,       // 永豐商店
    /\/products\/[^\/]+/i,        // Shopify / SHOPLINE
    /\/product\/[^\/]+/i,         // 通用格式
    /\/item\/[^\/]+/i,            // 蝦皮等
    /\/goods\/[^\/]+/i,           // 其他電商
    /\/p\/[^\/]+/i,               // 簡短格式
    /\/buy\/[^\/]+/i              // 購買連結
];

/**
 * 判斷 URL 是否為商品詳情頁
 */
function isProductUrl(url) {
    return PRODUCT_LINK_PATTERNS.some(pattern => pattern.test(url));
}

/**
 * 抓取分類頁面的所有商品連結
 * @param {string} categoryUrl - 分類頁面 URL
 * @param {Function} onProgress - 進度回調
 * @returns {Promise<string[]>} - 商品 URL 列表
 */
async function scrapeCategory(categoryUrl, onProgress = () => { }) {
    const productUrls = new Set(); // 使用 Set 避免重複
    const page = await getPage();

    // 從 URL 提取 base URL
    const baseUrl = new URL(categoryUrl);
    const origin = baseUrl.origin;

    try {
        // 前往第一頁
        await page.goto(categoryUrl, { waitUntil: 'networkidle', timeout: 60000 });

        // 處理可能的彈窗
        await closePopups(page);

        // 取得總頁數（一頁式商店可能只有 1 頁）
        const totalPages = await getTotalPages(page);
        console.log(`📄 總共 ${totalPages} 頁`);

        // 逐頁抓取
        for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
            onProgress(pageNum, totalPages);

            // 構建分頁 URL
            const pageUrl = pageNum === 1
                ? categoryUrl
                : `${categoryUrl.split('?')[0]}?page=${pageNum}`;

            if (pageNum > 1) {
                await page.goto(pageUrl, { waitUntil: 'networkidle', timeout: 60000 });
                await closePopups(page);
            }

            // 滾動頁面以載入懶加載圖片
            await autoScroll(page);

            // 等待商品列表加載（使用多種選擇器）
            await page.waitForSelector('a[href*="/product"], a[href*="/products/"], a[href*="/Product/"], .product-item a', { timeout: 10000 }).catch(() => { });

            // 提取商品連結
            const html = await page.content();
            const $ = cheerio.load(html);

            // 遍歷所有連結，找出商品連結
            $('a[href]').each((_, elem) => {
                let href = $(elem).attr('href');
                if (!href) return;

                // 確保是完整 URL
                if (href.startsWith('/')) {
                    href = origin + href;
                } else if (!href.startsWith('http')) {
                    return; // 跳過非 HTTP 連結
                }

                // 檢查是否為商品連結
                if (isProductUrl(href)) {
                    // 移除查詢參數，保留乾淨的 URL
                    const cleanUrl = href.split('?')[0];
                    productUrls.add(cleanUrl);
                }
            });

            console.log(`📦 第 ${pageNum} 頁：累計 ${productUrls.size} 個商品`);

            // 頁面間延遲
            if (pageNum < totalPages) {
                await delay(500);
            }
        }

        // 若傳統連結偵測無結果，嘗試一頁式商店解析
        if (productUrls.size === 0) {
            console.log('🔄 傳統連結偵測無結果，嘗試一頁式商店解析...');

            // 重新載入頁面並滾動
            await page.goto(categoryUrl, { waitUntil: 'networkidle', timeout: 60000 });
            await autoScroll(page);

            const html = await page.content();
            const { isOnePageShop, shopType } = detectSinglePageShop(categoryUrl, html);

            if (isOnePageShop) {
                console.log(`✅ 偵測到一頁式商店類型: ${shopType}`);
                const products = await extractProductsFromPage(page, shopType);

                // 將虛擬 URL 加入結果
                products.forEach(p => productUrls.add(p.virtualUrl));
                console.log(`📦 一頁式商店：找到 ${products.length} 個商品`);
            }
        }

    } catch (error) {
        console.error('分類頁面解析錯誤:', error);
        throw error;
    } finally {
        await page.context().close();
    }

    return Array.from(productUrls);
}

/**
 * 取得總頁數
 */
async function getTotalPages(page) {
    try {
        const html = await page.content();
        const $ = cheerio.load(html);

        // 尋找分頁連結
        const pageLinks = $('a[href*="?page="]');
        let maxPage = 1;

        pageLinks.each((_, elem) => {
            const href = $(elem).attr('href');
            const match = href.match(/page=(\d+)/);
            if (match) {
                const pageNum = parseInt(match[1], 10);
                if (pageNum > maxPage) {
                    maxPage = pageNum;
                }
            }
        });

        return maxPage;
    } catch (error) {
        console.error('取得總頁數錯誤:', error);
        return 1;
    }
}

/**
 * 延遲工具函數
 */
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 自動滾動頁面以觸發懶加載
 */
async function autoScroll(page) {
    await page.evaluate(async () => {
        await new Promise((resolve) => {
            let totalHeight = 0;
            const distance = 500;
            const timer = setInterval(() => {
                const scrollHeight = document.body.scrollHeight;
                window.scrollBy(0, distance);
                totalHeight += distance;

                if (totalHeight >= scrollHeight) {
                    clearInterval(timer);
                    resolve();
                }
            }, 100);

            // 最多滾動 5 秒
            setTimeout(() => {
                clearInterval(timer);
                resolve();
            }, 5000);
        });
    });

    // 滾動回頂部
    await page.evaluate(() => window.scrollTo(0, 0));
}

/**
 * 關閉頁面上可能的彈窗
 */
async function closePopups(page) {
    try {
        // 常見的彈窗關閉按鈕選擇器
        const popupCloseSelectors = [
            '[class*="close"]',
            '[class*="dismiss"]',
            '[aria-label="Close"]',
            '[aria-label="關閉"]',
            '.popup-close',
            '.modal-close',
            'button:has-text("×")',
            'button:has-text("X")',
            'button:has-text("關閉")',
            'button:has-text("Close")'
        ];

        for (const selector of popupCloseSelectors) {
            try {
                const closeBtn = await page.$(selector);
                if (closeBtn) {
                    const isVisible = await closeBtn.isVisible();
                    if (isVisible) {
                        await closeBtn.click();
                        await delay(300);
                    }
                }
            } catch {
                // 忽略單一選擇器的錯誤
            }
        }
    } catch (error) {
        // 忽略彈窗關閉錯誤
        console.log('⚠️ 彈窗處理跳過');
    }
}

module.exports = {
    scrapeCategory
};
