/**
 * 批量商品抓取工具 - Express 伺服器
 * 提供 API 端點供前端調用
 */

const express = require('express');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { scrapeCategory } = require('./src/scraper/categoryParser');
const { scrapeProduct } = require('./src/scraper/productParser');
const { exportToCSV } = require('./src/utils/csvExporter');
const { initBrowser, closeBrowser, getPage } = require('./src/scraper/browser');
const { analyzeUrl, isCategoryUrl, isProductDetailUrl } = require('./src/scraper/urlAnalyzer');

// AI 模組
const { detectPageType, extractProductLinks, extractProductsFromOnePage, PAGE_TYPES } = require('./src/ai/pageDetector');
const { extractProductFields } = require('./src/ai/fieldExtractor');

const app = express();
const PORT = process.env.PORT || 3000;

// 中介軟體
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 任務儲存（實際生產環境應使用 Redis 或資料庫）
const tasks = new Map();

/**
 * API: 分析 URL（智慧識別首頁/分類頁/商品頁）
 * AI 優先架構：有 API Key 時直接用 AI 分析頁面內容，不依賴 URL 模式
 * POST /api/analyze
 * Body: { url: string, apiKey?: string }
 */
app.post('/api/analyze', async (req, res) => {
    const { url, apiKey } = req.body;

    if (!url) {
        return res.status(400).json({ error: '請輸入網址' });
    }

    const result = {
        inputUrl: url,
        urlType: 'unknown',
        categoryUrls: [],
        suggestedAction: null,
        message: '',
        aiAnalysis: null
    };

    try {
        await initBrowser();
        const page = await getPage();

        // 載入頁面
        console.log('🌐 正在載入頁面...');
        await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });

        // 處理彈窗
        await closePopupsOnPage(page);

        // 自動滾動以觸發懶加載
        await autoScrollPage(page);

        const html = await page.content();
        const baseUrl = new URL(url).origin;

        // ========================================
        // AI 優先模式：有 API Key 時用 AI 分析內容
        // ========================================
        if (apiKey) {
            console.log('🤖 啟用 AI 智慧分析...');

            // 截圖供 AI 視覺分析
            const screenshot = await page.screenshot({ type: 'png', fullPage: false });

            // AI 頁面類型偵測（分析內容，非 URL）
            const aiResult = await detectPageType({
                apiKey,
                screenshot,
                htmlSnippet: html.substring(0, 15000),
                url
            });

            if (aiResult.success) {
                result.aiAnalysis = {
                    pageType: aiResult.pageType,
                    confidence: aiResult.confidence,
                    reason: aiResult.reason
                };

                console.log(`🎯 AI 識別結果: ${aiResult.pageType} (信心度 ${Math.round(aiResult.confidence * 100)}%)`);

                // 根據 AI 判斷設定結果
                // ========================================
                // 新策略：基於內容分析，不依賴 URL 模式
                // ========================================

                if (aiResult.pageType === PAGE_TYPES.HAS_PRODUCTS) {
                    // ✅ 頁面上有可購買的商品 → 直接提取
                    console.log(`✅ 頁面有商品！嘗試提取...`);
                    result.urlType = 'category';
                    result.categoryUrls = [{ url, name: 'AI 識別的商品頁' }];
                    result.suggestedAction = 'scrape_directly';
                    result.message = `AI 分析：頁面上有可購買的商品（信心度 ${Math.round(aiResult.confidence * 100)}%）`;

                    // 先嘗試提取商品連結
                    console.log('🔗 AI 正在提取商品連結...');
                    const linksResult = await extractProductLinks({
                        apiKey,
                        html,
                        baseUrl
                    });

                    if (linksResult.success && linksResult.productUrls.length >= 3) {
                        // 有足夠商品連結，使用逐一抓取模式
                        result.aiProductUrls = linksResult.productUrls;
                        result.message += ` | 找到 ${linksResult.productUrls.length} 個商品連結`;
                        console.log(`📦 找到 ${linksResult.productUrls.length} 個商品連結`);
                    } else {
                        // 商品連結太少，可能是一頁式商店 → 直接提取
                        console.log('🏪 嘗試一頁式商店直接提取...');
                        const fullScreenshot = await page.screenshot({ type: 'png', fullPage: true });

                        const onePageResult = await extractProductsFromOnePage({
                            apiKey,
                            html,
                            screenshot: fullScreenshot,
                            baseUrl
                        });

                        if (onePageResult.success && onePageResult.products.length > 0) {
                            result.isOnePage = true;
                            result.aiExtractedProducts = onePageResult.products;
                            result.suggestedAction = 'use_extracted_products';
                            result.message = `AI 分析：一頁式商店，直接提取到 ${onePageResult.products.length} 個商品`;
                            console.log(`🎉 一頁式商店：提取到 ${onePageResult.products.length} 個商品`);
                        } else {
                            result.message += ` | 未能提取商品資訊`;
                        }
                    }

                } else if (aiResult.pageType === PAGE_TYPES.PRODUCT_DETAIL) {
                    // AI 識別為單一商品詳情頁
                    // 但可能是 1shop 等一頁式商店，需要嘗試提取
                    console.log('🔍 AI 識別為商品詳情頁，嘗試一頁式商店提取...');

                    // 先嘗試提取商品連結
                    const linksResult = await extractProductLinks({
                        apiKey,
                        html,
                        baseUrl
                    });

                    if (linksResult.success && linksResult.productUrls.length >= 3) {
                        // 找到多個商品連結，可能 AI 誤判了
                        console.log(`⚠️ AI 誤判！實際找到 ${linksResult.productUrls.length} 個商品連結`);
                        result.urlType = 'category';
                        result.categoryUrls = [{ url, name: '商品列表' }];
                        result.aiProductUrls = linksResult.productUrls;
                        result.suggestedAction = 'scrape_directly';
                        result.message = `發現 ${linksResult.productUrls.length} 個商品連結`;
                    } else {
                        // 無論商品連結數量如何，都嘗試一頁式商店提取
                        // 這對於 1shop 等平台非常重要
                        console.log('🏪 嘗試一頁式商店直接提取...');
                        const fullScreenshot = await page.screenshot({ type: 'png', fullPage: true });

                        const onePageResult = await extractProductsFromOnePage({
                            apiKey,
                            html,
                            screenshot: fullScreenshot,
                            baseUrl
                        });

                        if (onePageResult.success && onePageResult.products.length > 0) {
                            result.urlType = 'category';
                            result.isOnePage = true;
                            result.aiExtractedProducts = onePageResult.products;
                            result.suggestedAction = 'use_extracted_products';
                            result.message = `一頁式商店，直接提取到 ${onePageResult.products.length} 個商品`;
                            console.log(`🎉 一頁式商店：提取到 ${onePageResult.products.length} 個商品`);
                        } else {
                            // 真的只有一個商品，嘗試提取該商品資訊
                            result.urlType = 'product';
                            result.suggestedAction = 'single_product';
                            result.message = `AI 分析：這是商品詳情頁（信心度 ${Math.round(aiResult.confidence * 100)}%）`;
                        }
                    }

                } else if (aiResult.pageType === PAGE_TYPES.NO_PRODUCTS) {
                    // ❌ AI 認為頁面沒有商品，但可能誤判
                    // 先嘗試一頁式商店直接提取（容器分析），因為 AI 可能漏看
                    console.log(`⚠️ AI 認為頁面沒有商品，但先嘗試容器分析提取...`);

                    const fullScreenshot = await page.screenshot({ type: 'png', fullPage: true });
                    const onePageResult = await extractProductsFromOnePage({
                        apiKey,
                        html,
                        screenshot: fullScreenshot,
                        baseUrl
                    });

                    if (onePageResult.success && onePageResult.products.length > 0) {
                        // 容器分析成功！AI 誤判了
                        console.log(`🎉 容器分析成功！找到 ${onePageResult.products.length} 個商品（AI 誤判為 no_products）`);
                        result.urlType = 'category';
                        result.isOnePage = true;
                        result.aiExtractedProducts = onePageResult.products;
                        result.suggestedAction = 'use_extracted_products';
                        result.message = `容器分析：找到 ${onePageResult.products.length} 個商品`;
                    } else {
                        // 容器分析也失敗，使用 AI 建議的連結
                        result.urlType = 'no_products';
                        result.message = `AI 分析：頁面上沒有商品 - ${aiResult.reason}`;

                        const suggestedLinks = aiResult.suggestedLinks || [];

                        if (suggestedLinks.length > 0) {
                            console.log(`🔗 AI 建議 ${suggestedLinks.length} 個可能的商品頁連結`);

                            const formattedLinks = suggestedLinks.map((link, i) => {
                                let fullUrl = link;
                                if (link.startsWith('/')) {
                                    fullUrl = baseUrl + link;
                                } else if (!link.startsWith('http')) {
                                    fullUrl = baseUrl + '/' + link;
                                }
                                return { url: fullUrl, name: `AI 建議連結 ${i + 1}` };
                            });

                            result.categoryUrls = formattedLinks;
                            result.suggestedAction = 'select_suggested_link';
                            result.message += ` | AI 建議 ${formattedLinks.length} 個可能的商品頁連結`;
                        } else {
                            // AI 沒有建議連結，嘗試探測常見路徑
                            console.log('🔍 AI 沒有建議連結，嘗試探測 /shop/ 頁面...');
                            const probeResult = await probeShopPage(page, baseUrl);

                            if (probeResult.exists) {
                                console.log(`🏪 探測成功：${probeResult.url}，自動分析商品...`);

                                const shopHtml = await page.content();
                                const linksResult = await extractProductLinks({
                                    apiKey,
                                    html: shopHtml,
                                    baseUrl
                                });

                                if (linksResult.success && linksResult.productUrls.length >= 1) {
                                    result.urlType = 'category';
                                    result.categoryUrls = [{ url: probeResult.url, name: '商店頁' }];
                                    result.aiProductUrls = linksResult.productUrls;
                                    result.suggestedAction = 'scrape_directly';
                                    result.message = `自動探測到商店頁，找到 ${linksResult.productUrls.length} 個商品連結`;
                                    console.log(`📦 商店頁找到 ${linksResult.productUrls.length} 個商品連結`);
                                } else {
                                    const shopScreenshot = await page.screenshot({ type: 'png', fullPage: true });
                                    const shopOnePageResult = await extractProductsFromOnePage({
                                        apiKey,
                                        html: shopHtml,
                                        screenshot: shopScreenshot,
                                        baseUrl
                                    });

                                    if (shopOnePageResult.success && shopOnePageResult.products.length > 0) {
                                        result.urlType = 'category';
                                        result.isOnePage = true;
                                        result.aiExtractedProducts = shopOnePageResult.products;
                                        result.suggestedAction = 'use_extracted_products';
                                        result.message = `自動探測到商店頁，直接提取到 ${shopOnePageResult.products.length} 個商品`;
                                        console.log(`🎉 商店頁直接提取到 ${shopOnePageResult.products.length} 個商品`);
                                    } else {
                                        result.categoryUrls = [{ url: probeResult.url, name: '商店頁' }];
                                        result.suggestedAction = 'redirect_to_shop';
                                        result.redirectUrl = probeResult.url;
                                        result.message = `探測到商店頁 ${probeResult.url}，請選擇抓取`;
                                    }
                                }
                            } else {
                                result.message += ' | 請嘗試輸入商店頁或分類頁網址';
                            }
                        }
                    }

                } else {
                    // 非電商頁面
                    result.urlType = 'other';
                    result.message = `AI 分析：這不是電商頁面（${aiResult.reason}）`;
                }
            } else {
                // AI 分析失敗，回退到傳統分析
                console.log('⚠️ AI 分析失敗，回退到傳統模式:', aiResult.error);
                await fallbackToTraditionalAnalysis(result, html, url, baseUrl);
            }

        } else {
            // ========================================
            // 無 API Key：使用傳統分析（掃描頁面連結）
            // ========================================
            console.log('📋 無 API Key，使用傳統分析...');
            await fallbackToTraditionalAnalysis(result, html, url, baseUrl);
        }

        await page.context().close();
        await closeBrowser();
        res.json(result);

    } catch (error) {
        console.error('❌ 分析錯誤:', error.message);
        await closeBrowser();
        res.status(500).json({ error: error.message });
    }
});

/**
 * 傳統分析回退方案（掃描頁面連結結構）
 */
async function fallbackToTraditionalAnalysis(result, html, url, baseUrl) {
    const cheerio = require('cheerio');
    const $ = cheerio.load(html);

    // 檢查是否有商品連結
    const productLinks = [];
    $('a[href]').each((_, elem) => {
        const href = $(elem).attr('href');
        if (!href) return;

        // 檢查是否為商品連結
        if (/\/(products?|item|goods|p|buy)\//i.test(href)) {
            let fullUrl = href;
            if (href.startsWith('/')) fullUrl = baseUrl + href;
            else if (!href.startsWith('http')) return;

            productLinks.push(fullUrl);
        }
    });

    // 去重
    const uniqueLinks = [...new Set(productLinks)];

    if (uniqueLinks.length >= 3) {
        // 有多個商品連結，可能是列表頁
        result.urlType = 'category';
        result.categoryUrls = [{ url, name: '偵測到的商品列表頁' }];
        result.suggestedAction = 'scrape_directly';
        result.message = `傳統分析：頁面上有 ${uniqueLinks.length} 個商品連結`;
    } else if (uniqueLinks.length === 1) {
        result.urlType = 'product';
        result.suggestedAction = 'single_product';
        result.message = '傳統分析：這可能是商品頁面';
    } else {
        result.urlType = 'unknown';
        result.message = '傳統分析：無法識別頁面類型。建議輸入 API Key 啟用 AI 智慧分析。';
    }
}

/**
 * 掃描頁面尋找分類連結
 */
function scanPageForCategories(html, baseUrl) {
    const cheerio = require('cheerio');
    const $ = cheerio.load(html);
    const categories = [];

    $('a[href]').each((_, elem) => {
        const href = $(elem).attr('href');
        const text = $(elem).text().trim();

        if (!href || !text) return;
        if (text.length > 50) return; // 過長的文字不太可能是分類名

        // 分類連結特徵
        if (/\/(categor|collection|shop|store|brand|c)\//i.test(href)) {
            let fullUrl = href;
            if (href.startsWith('/')) fullUrl = baseUrl + href;
            else if (!href.startsWith('http')) return;

            categories.push({ url: fullUrl, name: text });
        }
    });

    // 去重
    const seen = new Set();
    return categories.filter(c => {
        if (seen.has(c.url)) return false;
        seen.add(c.url);
        return true;
    });
}

/**
 * 尋找 WooCommerce 商店頁面
 * @param {string} html - 頁面 HTML
 * @param {string} baseUrl - 網站基礎 URL
 * @returns {string|null} - 商店頁 URL 或 null
 */
function findShopPage(html, baseUrl) {
    const cheerio = require('cheerio');
    const $ = cheerio.load(html);

    // 常見的商店頁面 URL 模式
    const shopPatterns = [
        /^\/?shop\/?$/i,
        /^\/?store\/?$/i,
        /^\/?products\/?$/i,
        /^\/?all-products\/?$/i,
        /^\/?catalogue\/?$/i,
        /^\/?catalog\/?$/i
    ];

    // 常見的商店連結文字
    const shopTextPatterns = [
        /^shop$/i, /^商店$/i, /^購物$/i, /^所有商品$/i, /^products$/i,
        /^all products$/i, /^store$/i, /^catalogue$/i, /^browse$/i, /^瀏覽商品$/i
    ];

    let shopUrl = null;

    $('a[href]').each((_, elem) => {
        if (shopUrl) return; // 已找到就跳過

        const href = $(elem).attr('href') || '';
        const text = $(elem).text().trim();

        // 檢查 URL 模式
        for (const pattern of shopPatterns) {
            const pathname = href.replace(baseUrl, '').split('?')[0];
            if (pattern.test(pathname)) {
                shopUrl = href.startsWith('http') ? href : baseUrl + (href.startsWith('/') ? href : '/' + href);
                return;
            }
        }

        // 檢查連結文字
        for (const pattern of shopTextPatterns) {
            if (pattern.test(text) && href.length > 1) {
                shopUrl = href.startsWith('http') ? href : baseUrl + (href.startsWith('/') ? href : '/' + href);
                return;
            }
        }
    });

    // 如果沒找到，嘗試常見的 WooCommerce 路徑
    if (!shopUrl) {
        const commonPaths = ['/shop/', '/shop', '/store/', '/store', '/products/'];
        for (const path of commonPaths) {
            // 檢查 HTML 中是否存在這個路徑
            if (html.includes(`href="${path}`) || html.includes(`href="${baseUrl}${path}`)) {
                shopUrl = baseUrl + path;
                break;
            }
        }
    }

    return shopUrl;
}

/**
 * 主動探測商店頁面是否存在
 * 訪問常見的電商路徑，檢查是否返回有效的商品列表頁
 * @param {Page} page - Playwright 頁面物件
 * @param {string} baseUrl - 網站基礎 URL
 * @returns {Promise<Object>} - { exists: boolean, url: string, productCount: number }
 */
async function probeShopPage(page, baseUrl) {
    const cheerio = require('cheerio');

    // 常見的 WooCommerce / Shopify / 電商平台商店路徑
    const pathsToTry = [
        // Shopify
        '/collections/all',
        '/collections',
        // WooCommerce
        '/shop/',
        '/shop',
        '/store/',
        '/products/',
        '/all-products/',
        '/catalogue/',
        // 其他平台
        '/kategori/',
        '/category/'
    ];

    for (const path of pathsToTry) {
        const testUrl = baseUrl + path;

        try {
            console.log(`🔍 探測: ${testUrl}`);

            // 導航到測試 URL
            const response = await page.goto(testUrl, {
                waitUntil: 'domcontentloaded',
                timeout: 15000
            });

            // 檢查是否返回 200 OK
            if (!response || response.status() !== 200) {
                continue;
            }

            // 檢查頁面是否有商品（WooCommerce 常用 class）
            const html = await page.content();
            const $ = cheerio.load(html);

            // WooCommerce / Shopify 產品選擇器
            const productSelectors = [
                // Shopify
                '.grid__item',
                '.collection-product',
                '.product-grid-item',
                '.product-card',
                // WooCommerce
                '.product',
                '.products .product',
                '.woocommerce-loop-product',
                '[class*="product-card"]',
                '[class*="product-item"]',
                'article.product',
                // 通用
                '[data-product-id]',
                '.product-box'
            ];

            let productCount = 0;
            for (const selector of productSelectors) {
                const count = $(selector).length;
                if (count > productCount) {
                    productCount = count;
                }
            }

            // 如果找到商品，視為成功
            if (productCount >= 2) {
                return {
                    exists: true,
                    url: testUrl,
                    productCount
                };
            }

            // 也檢查是否有 /product/ 連結
            const productLinks = $('a[href*="/product/"]').length;
            if (productLinks >= 3) {
                return {
                    exists: true,
                    url: testUrl,
                    productCount: productLinks
                };
            }

        } catch (err) {
            // 導航失敗（404 等），繼續嘗試下一個路徑
            console.log(`⚠️ ${testUrl} 不存在或載入失敗`);
        }
    }

    return { exists: false, url: null, productCount: 0 };
}

/**
 * 自動滾動頁面
 */
async function autoScrollPage(page) {
    try {
        await page.evaluate(async () => {
            await new Promise((resolve) => {
                let totalHeight = 0;
                const distance = 500;
                const timer = setInterval(() => {
                    window.scrollBy(0, distance);
                    totalHeight += distance;
                    if (totalHeight >= document.body.scrollHeight || totalHeight > 5000) {
                        clearInterval(timer);
                        resolve();
                    }
                }, 100);
                setTimeout(() => { clearInterval(timer); resolve(); }, 3000);
            });
        });
        await page.evaluate(() => window.scrollTo(0, 0));
    } catch { /* 忽略滾動錯誤 */ }
}

/**
 * 關閉頁面彈窗
 */
async function closePopupsOnPage(page) {
    try {
        const closeSelectors = ['[class*="close"]', '[aria-label="Close"]', '.modal-close'];
        for (const sel of closeSelectors) {
            const btn = await page.$(sel);
            if (btn && await btn.isVisible()) {
                await btn.click();
                await new Promise(r => setTimeout(r, 300));
            }
        }
    } catch { /* 忽略彈窗錯誤 */ }
}


/**
 * API: 開始抓取任務
 * POST /api/scrape
 * Body: { url: string } 或 { urls: string[] } 或 { productUrls: string[] }
 * 如果傳入 productUrls（AI 提取的商品連結），直接使用它們，跳過分類解析
 */
app.post('/api/scrape', async (req, res) => {
    const { url, urls, productUrls } = req.body;
    const targetUrls = urls || (url ? [url] : []);

    // URL 驗證
    if (targetUrls.length === 0 && (!productUrls || productUrls.length === 0)) {
        return res.status(400).json({
            error: '請輸入有效的網址'
        });
    }

    const taskId = uuidv4();

    // 初始化任務狀態
    tasks.set(taskId, {
        status: 'pending',
        progress: 0,
        total: 0,
        current: 0,
        message: '正在初始化...',
        products: [],
        csvPath: null,
        error: null,
        createdAt: new Date()
    });

    // 非同步執行爬蟲任務
    // 如果有 AI 提取的商品連結，直接使用；否則用傳統的分類解析
    if (productUrls && productUrls.length > 0) {
        console.log(`📦 使用 AI 提取的 ${productUrls.length} 個商品連結`);
        processScrapeTaskWithProductUrls(taskId, productUrls);
    } else {
        processScrapeTask(taskId, targetUrls);
    }

    res.json({
        taskId,
        message: '任務已建立，請使用 taskId 查詢進度'
    });
});

/**
 * API: 查詢任務狀態
 * GET /api/status/:taskId
 */
app.get('/api/status/:taskId', (req, res) => {
    const { taskId } = req.params;
    const task = tasks.get(taskId);

    if (!task) {
        return res.status(404).json({ error: '任務不存在' });
    }

    res.json({
        status: task.status,
        progress: task.progress,
        total: task.total,
        current: task.current,
        message: task.message,
        productCount: task.products.length,
        csvReady: !!task.csvPath,
        error: task.error
    });
});

/**
 * API: 下載 CSV 檔案
 * GET /api/download/:taskId
 */
app.get('/api/download/:taskId', (req, res) => {
    const { taskId } = req.params;
    const task = tasks.get(taskId);

    if (!task) {
        return res.status(404).json({ error: '任務不存在' });
    }

    if (!task.csvPath) {
        return res.status(400).json({ error: 'CSV 檔案尚未準備好' });
    }

    const fs = require('fs');

    // 檢查檔案是否存在
    if (!fs.existsSync(task.csvPath)) {
        return res.status(404).json({ error: 'CSV 檔案不存在' });
    }

    const filename = `products_${taskId.substring(0, 8)}.csv`;

    // 使用 res.download 下載檔案
    res.download(task.csvPath, filename, (err) => {
        if (err) {
            console.error('下載錯誤:', err);
            if (!res.headersSent) {
                res.status(500).json({ error: '下載失敗' });
            }
        }
    });
});

/**
 * API: 取得商品列表
 * GET /api/products/:taskId
 */
app.get('/api/products/:taskId', (req, res) => {
    const { taskId } = req.params;
    const task = tasks.get(taskId);

    if (!task) {
        return res.status(404).json({ error: '任務不存在' });
    }

    if (task.status !== 'completed') {
        return res.status(400).json({ error: '任務尚未完成' });
    }

    // 為每個商品加上 index 作為 ID
    const productsWithId = task.products.map((product, index) => ({
        id: index,
        ...product
    }));

    res.json({
        products: productsWithId,
        total: productsWithId.length
    });
});

/**
 * API: 下載選中的商品
 * POST /api/download-selected/:taskId
 */
app.post('/api/download-selected/:taskId', async (req, res) => {
    const { taskId } = req.params;
    const { selectedIds } = req.body;
    const task = tasks.get(taskId);

    if (!task) {
        return res.status(404).json({ error: '任務不存在' });
    }

    if (!selectedIds || !Array.isArray(selectedIds) || selectedIds.length === 0) {
        return res.status(400).json({ error: '請選擇至少一個商品' });
    }

    // 篩選出選中的商品
    const selectedProducts = selectedIds
        .filter(id => id >= 0 && id < task.products.length)
        .map(id => task.products[id]);

    if (selectedProducts.length === 0) {
        return res.status(400).json({ error: '無效的商品選擇' });
    }

    // 產生臨時 CSV 檔案
    const tempFilename = `selected_${taskId.substring(0, 8)}_${Date.now()}.csv`;
    const tempPath = path.join(__dirname, 'output', tempFilename);

    try {
        const { exportToCsv } = require('./src/utils/csvExporter');
        await exportToCsv(selectedProducts, tempPath);

        res.download(tempPath, `products_selected_${selectedProducts.length}.csv`, (err) => {
            // 下載完成後刪除臨時檔案
            const fs = require('fs');
            fs.unlink(tempPath, () => { });

            if (err && !res.headersSent) {
                res.status(500).json({ error: '下載失敗' });
            }
        });
    } catch (error) {
        console.error('匯出選中商品錯誤:', error);
        res.status(500).json({ error: '匯出失敗' });
    }
});

/**
 * 處理爬蟲任務
 * @param {string} taskId - 任務 ID
 * @param {string[]} categoryUrls - 分類 URL 陣列
 */
async function processScrapeTask(taskId, categoryUrls) {
    const task = tasks.get(taskId);

    try {
        // 更新狀態：初始化瀏覽器
        task.status = 'running';
        task.message = '正在啟動瀏覽器...';

        await initBrowser();

        // 步驟 1：解析所有分類頁面，取得所有商品連結
        const allProductUrls = [];

        for (let catIndex = 0; catIndex < categoryUrls.length; catIndex++) {
            const catUrl = categoryUrls[catIndex];
            task.message = `正在解析分類 ${catIndex + 1}/${categoryUrls.length}...`;

            const productUrls = await scrapeCategory(catUrl, (page, total) => {
                task.message = `分類 ${catIndex + 1}/${categoryUrls.length} - 掃描分頁 ${page}/${total}...`;
            });

            allProductUrls.push(...productUrls);
        }

        // 去重
        const uniqueProductUrls = [...new Set(allProductUrls)];

        task.total = uniqueProductUrls.length;
        task.message = `找到 ${uniqueProductUrls.length} 個商品，開始抓取詳情...`;

        // 步驟 2：逐一抓取商品詳情
        for (let i = 0; i < uniqueProductUrls.length; i++) {
            task.current = i + 1;
            task.progress = Math.round((i + 1) / uniqueProductUrls.length * 100);
            task.message = `正在抓取第 ${i + 1}/${uniqueProductUrls.length} 個商品...`;

            try {
                const product = await scrapeProduct(uniqueProductUrls[i]);
                if (product) {
                    task.products.push(product);
                }
            } catch (err) {
                console.error(`抓取商品失敗: ${uniqueProductUrls[i]}`, err.message);
                // 單一商品失敗不中斷整體任務
            }

            // 請求間隔：1-2 秒隨機延遲（反爬蟲）
            await delay(1000 + Math.random() * 1000);
        }

        // 步驟 3：匯出 CSV
        task.message = '正在生成 CSV 檔案...';
        const csvPath = await exportToCSV(task.products, taskId);
        task.csvPath = csvPath;

        // 完成
        task.status = 'completed';
        task.progress = 100;
        task.message = `完成！共抓取 ${task.products.length} 個商品`;

    } catch (error) {
        console.error('爬蟲任務錯誤:', error);
        task.status = 'error';
        task.error = error.message;
        task.message = `錯誤: ${error.message}`;
    } finally {
        await closeBrowser();
    }
}

/**
 * 處理爬蟲任務（使用 AI 提取的商品連結）
 * 跳過分類解析，直接抓取商品詳情
 * @param {string} taskId - 任務 ID
 * @param {string[]} productUrls - AI 提取的商品連結陣列
 */
async function processScrapeTaskWithProductUrls(taskId, productUrls) {
    const task = tasks.get(taskId);

    try {
        task.status = 'running';
        task.message = '正在啟動瀏覽器...';

        await initBrowser();

        // 去重
        const uniqueProductUrls = [...new Set(productUrls)];

        task.total = uniqueProductUrls.length;
        task.message = `AI 找到 ${uniqueProductUrls.length} 個商品，開始抓取詳情...`;
        console.log(`📦 開始抓取 ${uniqueProductUrls.length} 個商品`);

        // 逐一抓取商品詳情
        for (let i = 0; i < uniqueProductUrls.length; i++) {
            task.current = i + 1;
            task.progress = Math.round((i + 1) / uniqueProductUrls.length * 100);
            task.message = `正在抓取第 ${i + 1}/${uniqueProductUrls.length} 個商品...`;

            try {
                const product = await scrapeProduct(uniqueProductUrls[i]);
                if (product) {
                    task.products.push(product);
                    console.log(`✅ [${i + 1}/${uniqueProductUrls.length}] ${product.productName?.substring(0, 30)}...`);
                }
            } catch (err) {
                console.error(`❌ 抓取商品失敗: ${uniqueProductUrls[i]}`, err.message);
            }

            // 請求間隔
            await delay(800 + Math.random() * 500);
        }

        // 匯出 CSV
        task.message = '正在生成 CSV 檔案...';
        const csvPath = await exportToCSV(task.products, taskId);
        task.csvPath = csvPath;

        // 完成
        task.status = 'completed';
        task.progress = 100;
        task.message = `完成！共抓取 ${task.products.length} 個商品`;
        console.log(`🎉 任務完成：共 ${task.products.length} 個商品`);

    } catch (error) {
        console.error('爬蟲任務錯誤:', error);
        task.status = 'error';
        task.error = error.message;
        task.message = `錯誤: ${error.message}`;
    } finally {
        await closeBrowser();
    }
}

/**
 * 延遲工具函數
 */
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// 啟動伺服器
app.listen(PORT, () => {
    console.log(`🚀 伺服器已啟動: http://localhost:${PORT}`);
    console.log(`📦 批量商品抓取工具就緒`);
});

// 優雅關閉
process.on('SIGINT', async () => {
    console.log('\n正在關閉伺服器...');
    await closeBrowser();
    process.exit(0);
});
