/**
 * AI 頁面偵測器
 * 使用 Gemini Vision API 識別網頁類型
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');
const { AI_CONFIG, PAGE_TYPES, PAGE_DETECTOR_PROMPT, PRODUCT_LINK_EXTRACTOR_PROMPT } = require('./config');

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
 * 使用 AI 偵測頁面類型
 * @param {Object} options - 選項
 * @param {string} options.apiKey - Gemini API Key
 * @param {Buffer} options.screenshot - 頁面截圖 Buffer
 * @param {string} options.htmlSnippet - HTML 片段（可選）
 * @param {string} options.url - 頁面 URL
 * @returns {Promise<Object>} - 偵測結果
 */
async function detectPageType({ apiKey, screenshot, htmlSnippet, url }) {
    try {
        const model = createGeminiClient(apiKey);

        // 構建提示內容
        const parts = [
            { text: PAGE_DETECTOR_PROMPT },
            { text: `\n\n網頁 URL: ${url}` }
        ];

        // 添加截圖
        if (screenshot) {
            parts.push({
                inlineData: {
                    mimeType: 'image/png',
                    data: screenshot.toString('base64')
                }
            });
        }

        // 添加 HTML 片段（如果有的話）
        if (htmlSnippet) {
            parts.push({
                text: `\n\nHTML 片段（僅供參考）:\n${htmlSnippet.substring(0, 5000)}`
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

        return {
            success: true,
            pageType: parsed.pageType || PAGE_TYPES.OTHER,
            confidence: parsed.confidence || 0.5,
            reason: parsed.reason || '',
            productLinks: parsed.productLinks || [],
            raw: text
        };

    } catch (error) {
        console.error('❌ AI 頁面偵測錯誤:', error.message);
        return {
            success: false,
            pageType: PAGE_TYPES.OTHER,
            confidence: 0,
            reason: error.message,
            productLinks: [],
            error: error.message
        };
    }
}

/**
 * 使用 AI 從商品列表頁提取商品連結
 * @param {Object} options - 選項
 * @param {string} options.apiKey - Gemini API Key
 * @param {string} options.html - 完整 HTML
 * @param {string} options.baseUrl - 網站基礎 URL
 * @returns {Promise<Object>} - 提取結果
 */
async function extractProductLinks({ apiKey, html, baseUrl }) {
    try {
        const model = createGeminiClient(apiKey);

        // 截取 HTML 的關鍵部分（避免超過 token 限制）
        const trimmedHtml = html.substring(0, 30000);

        const result = await model.generateContent([
            { text: PRODUCT_LINK_EXTRACTOR_PROMPT },
            { text: `\n\n網站基礎 URL: ${baseUrl}` },
            { text: `\n\nHTML 內容:\n${trimmedHtml}` }
        ]);

        const response = await result.response;
        const text = response.text();

        // 解析 JSON 回應
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('AI 回應格式錯誤');
        }

        const parsed = JSON.parse(jsonMatch[0]);

        // 確保 URL 是完整的
        const productUrls = (parsed.productUrls || []).map(url => {
            if (url.startsWith('http')) return url;
            if (url.startsWith('/')) return `${baseUrl}${url}`;
            return `${baseUrl}/${url}`;
        });

        return {
            success: true,
            productUrls,
            totalFound: parsed.totalFound || productUrls.length,
            linkPattern: parsed.linkPattern || ''
        };

    } catch (error) {
        console.error('❌ AI 商品連結提取錯誤:', error.message);
        return {
            success: false,
            productUrls: [],
            totalFound: 0,
            error: error.message
        };
    }
}

/**
 * 使用 AI 從一頁式商店直接提取所有商品資訊
 * @param {Object} options - 選項
 * @param {string} options.apiKey - Gemini API Key
 * @param {string} options.html - 完整 HTML
 * @param {Buffer} options.screenshot - 頁面截圖
 * @param {string} options.baseUrl - 網站基礎 URL
 * @returns {Promise<Object>} - 提取結果，包含所有商品
 */
async function extractProductsFromOnePage({ apiKey, html, screenshot, baseUrl }) {
    try {
        const { ONE_PAGE_PRODUCT_EXTRACTOR_PROMPT } = require('./config');
        const cheerio = require('cheerio');
        const model = createGeminiClient(apiKey);

        const $ = cheerio.load(html);

        // ========================================
        // 提取商店名稱
        // ========================================
        let storeName = '';

        // 1. 優先使用 og:site_name
        const ogSiteName = $('meta[property="og:site_name"]').attr('content');
        if (ogSiteName && ogSiteName.trim()) {
            storeName = ogSiteName.trim();
        }

        // 2. 嘗試從 title 提取（通常格式為 "頁面標題 | 商店名" 或 "頁面標題 - 商店名"）
        if (!storeName) {
            const title = $('title').text().trim();
            if (title) {
                // 嘗試提取 | 或 - 後面的部分
                const separators = [' | ', ' - ', ' – ', ' — ', '::'];
                for (const sep of separators) {
                    if (title.includes(sep)) {
                        const parts = title.split(sep);
                        // 取最後一部分作為商店名
                        storeName = parts[parts.length - 1].trim();
                        break;
                    }
                }
                // 如果沒找到分隔符，使用整個 title（但限制長度）
                if (!storeName) {
                    storeName = title.substring(0, 50);
                }
            }
        }

        // 3. 從域名提取作為備用
        if (!storeName) {
            try {
                const url = new URL(baseUrl);
                storeName = url.hostname.replace('www.', '');
            } catch {
                storeName = '未知商店';
            }
        }

        console.log(`🏪 商店名稱: ${storeName}`);

        // ========================================
        // 策略 0：容器結構分析（最準確）
        // 從商品容器中同時提取商品資訊和圖片
        // ========================================
        const containerProducts = [];

        // 常見的商品容器選擇器（順序重要，優先使用更具體的選擇器）
        const containerSelectors = [
            // ECPay 綠界收款站 (cashier.ecpay.com.tw)
            '.slc-list a[href^="/product/"]',
            'a[href^="/product/"]',
            // 1shop (一頁購物) 平台 - tapin.cool 等
            '.product.row',
            'div.product',
            // 通用電商
            '.product-item',
            '.product-card',
            '.product-thumb',
            '.product-box',
            '.item-box',
            '.goods-item',
            '.grid-item',
            // WooCommerce
            '.woocommerce-loop-product__link',
            'li.product',
            '.products .product',
            '.product',
            // Shopify
            '.grid__item',
            // OpenCart / QDM 網站 (gingertw.com 等)
            '.product-layout',
            '.col-md-3.col-xs-6',  // gingertw.com 商品格式
            '.col-sm-3.col-xs-6',
            '.col-lg-3.col-md-4',
            // 其他平台
            '[class*="product-item"]',
            '[class*="product-card"]',
            // freestore.tw
            '.pro_block',
            '.product_item',
            // 通用連結選擇器（放最後作為 fallback）
            'a[href*="product"][href*="product_id"]'
        ];

        // 從元素中提取圖片 URL（增強版）
        const getImageFromElement = ($container) => {
            // 優先使用特定圖片容器選擇器（OpenCart / QDM 等）
            const imgContainerSelectors = [
                // ECPay 綠界收款站
                '.scl-pic img',
                // 1shop 平台 - 使用 data-fancybox
                'a[data-fancybox] img',
                'a[data-fancybox]',
                // OpenCart / QDM 等
                '.prod_image img',
                '.product-image img',
                '.image img',
                '.thumb img'
            ];
            for (const imgSelector of imgContainerSelectors) {
                const $specificImg = $container.find(imgSelector).first();
                if ($specificImg.length) {
                    // 1shop: data-fancybox 的 a 標籤可能有 href 是大圖
                    if ($specificImg.is('a') && $specificImg.attr('href')) {
                        const href = $specificImg.attr('href');
                        if (href && !href.startsWith('#') && !href.startsWith('javascript')) {
                            return ensureFullUrl(href, baseUrl);
                        }
                    }
                    // 正常圖片提取
                    const src = $specificImg.attr('data-src')
                        || $specificImg.attr('data-srcset')?.split(',')[0]?.trim()?.split(' ')[0]
                        || $specificImg.attr('data-lazy-src')
                        || $specificImg.attr('src');
                    if (src && !src.includes('placeholder') && !src.includes('data:image') && src.length > 10) {
                        return ensureFullUrl(src, baseUrl);
                    }
                }
            }

            // Shopify 專用圖片選擇器
            const shopifySelectors = ['.card__main-image', '.product-image img', '.featured-image'];
            for (const imgSelector of shopifySelectors) {
                const $shopifyImg = $container.find(imgSelector).first();
                if ($shopifyImg.length) {
                    // Shopify 使用 data-srcset 或 data-src
                    let src = $shopifyImg.attr('data-src') || $shopifyImg.attr('data-srcset');
                    if (src && src.includes(',')) {
                        // 從 srcset 提取第一個 URL
                        src = src.split(',')[0].trim().split(' ')[0];
                    }
                    // 如果 data-src 沒有，嘗試 src（但過濾 SVG 佔位符）
                    if (!src || src.startsWith('data:image')) {
                        src = $shopifyImg.attr('src');
                    }
                    if (src && !src.startsWith('data:image') && src.length > 10) {
                        return ensureFullUrl(src, baseUrl);
                    }
                }
            }

            // 通用圖片提取（增強版）
            const $img = $container.find('img').first();
            if ($img.length) {
                // 優先順序：data-srcset > data-src > data-lazy-src > srcset > src
                let src = $img.attr('data-srcset');
                if (src && src.includes(',')) {
                    src = src.split(',')[0].trim().split(' ')[0];
                }
                if (!src || src.startsWith('data:image')) {
                    src = $img.attr('data-src')
                        || $img.attr('data-lazy-src')
                        || $img.attr('data-original');
                }
                if (!src || src.startsWith('data:image')) {
                    src = $img.attr('srcset');
                    if (src && src.includes(',')) {
                        src = src.split(',')[0].trim().split(' ')[0];
                    }
                }
                if (!src || src.startsWith('data:image')) {
                    src = $img.attr('src');
                }
                if (src && !src.startsWith('data:image') && !src.includes('placeholder') && src.length > 10) {
                    return ensureFullUrl(src, baseUrl);
                }
            }

            // 嘗試從 noscript 標籤提取（Shopify fallback）
            const $noscript = $container.find('noscript');
            if ($noscript.length) {
                const noscriptHtml = $noscript.html();
                if (noscriptHtml) {
                    const imgMatch = noscriptHtml.match(/src=["']([^"']+)["']/);
                    if (imgMatch && imgMatch[1] && !imgMatch[1].startsWith('data:image')) {
                        return ensureFullUrl(imgMatch[1], baseUrl);
                    }
                }
            }

            // 嘗試背景圖片
            const style = $container.attr('style') || $container.find('[style*="background"]').first().attr('style');
            if (style) {
                const match = style.match(/url\(['"]?([^'"\)]+)['"]?\)/);
                if (match && match[1]) {
                    return ensureFullUrl(match[1], baseUrl);
                }
            }
            return '';
        };

        // 嘗試每個容器選擇器
        for (const selector of containerSelectors) {
            const containers = $(selector);
            if (containers.length >= 2) { // 至少找到 2 個商品
                console.log(`📦 找到容器選擇器: ${selector} (${containers.length} 個)`);

                containers.each((index, container) => {
                    const $container = $(container);

                    // 提取商品連結
                    const $link = $container.is('a') ? $container : $container.find('a').first();
                    const productUrl = $link.attr('href') ? ensureFullUrl($link.attr('href'), baseUrl) : baseUrl;

                    // 提取商品名稱（從多個可能的位置，擴展選擇器）
                    let productName = '';
                    const nameSelectors = [
                        // ECPay 綠界收款站
                        '.scl-title',
                        // OpenCart / QDM 網站 (gingertw.com 等)
                        '#div_prod_name a', '#div_prod_name', '.prod_name a', '.prod_name',
                        // 通用電商
                        '.name', '.title', '.product-name', '.product-title', '.item-name', '.item-title',
                        'h2 a', 'h3 a', 'h4 a', 'h2', 'h3', 'h4', 'h5',
                        '.pro_name', '.product_name', '.goods-name', '.goods-title',
                        '[class*="name"] a', '[class*="title"] a', '[class*="name"]', '[class*="title"]',
                        '.caption a', '.caption', '.description', '.text'
                    ];
                    for (const ns of nameSelectors) {
                        const nameEl = $container.find(ns).first();
                        if (nameEl.length && nameEl.text().trim() && nameEl.text().trim().length > 2) {
                            productName = nameEl.text().trim();
                            break;
                        }
                    }

                    // 嘗試從圖片的 alt 屬性提取名稱
                    if (!productName) {
                        const imgAlt = $container.find('img').first().attr('alt');
                        if (imgAlt && imgAlt.trim().length > 2) {
                            productName = imgAlt.trim();
                        }
                    }

                    // 嘗試從 data 屬性提取名稱
                    if (!productName) {
                        const dataName = $container.attr('data-name') || $container.attr('data-product-name') || $container.attr('data-title');
                        if (dataName && dataName.trim().length > 2) {
                            productName = dataName.trim();
                        }
                    }

                    // 如果還沒找到，嘗試連結文字或連結 title
                    if (!productName && $link.length) {
                        productName = $link.attr('title') || $link.text().trim();
                        productName = productName.substring(0, 100);
                    }

                    // 提取價格（擴展選擇器）
                    let currentPrice = '';
                    const priceSelectors = [
                        // ECPay 綠界收款站
                        '.slp-sale', '.slp-normal',
                        // OpenCart / QDM 網站 (gingertw.com 等)
                        '#div_prod_price', '.prod_price',
                        // 通用電商
                        '.price', '.current-price', '.sale-price', '.special-price', '.final-price',
                        '.pro_price', '.product-price', '.item-price', '.goods-price',
                        '[class*="price"]', '[data-price]', '[data-prices]'
                    ];
                    for (const ps of priceSelectors) {
                        const priceEl = $container.find(ps).first();
                        if (priceEl.length && priceEl.text().trim()) {
                            // 嘗試提取數字價格
                            const priceText = priceEl.text().trim();
                            // 簡單清理，移除過多換行
                            currentPrice = priceText.replace(/\s+/g, ' ').substring(0, 50);
                            break;
                        }
                    }
                    // 嘗試從 data 屬性提取價格
                    if (!currentPrice) {
                        const dataPrice = $container.attr('data-price') || $container.find('[data-price]').first().attr('data-price');
                        if (dataPrice) {
                            currentPrice = '$' + dataPrice;
                        }
                    }

                    // 提取圖片（改進邏輯）
                    let imageUrl = getImageFromElement($container);

                    // 如果沒找到，嘗試更寬鬆的搜尋
                    if (!imageUrl) {
                        const $img = $container.find('img').first();
                        if ($img.length) {
                            // 嘗試所有可能的圖片屬性
                            const possibleAttrs = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'src', 'data-image'];
                            for (const attr of possibleAttrs) {
                                const val = $img.attr(attr);
                                if (val && val.length > 10 && !val.startsWith('data:')) {
                                    imageUrl = ensureFullUrl(val, baseUrl);
                                    break;
                                }
                            }
                        }
                    }

                    // 只有當找到商品名稱時才加入
                    if (productName && productName.length > 2) {
                        containerProducts.push({
                            storeName,  // 添加商店名稱
                            productId: `container_${index + 1}`,
                            productName: productName.substring(0, 200),
                            currentPrice,
                            originalPrice: '',
                            imageUrl,
                            productUrl
                        });
                    }
                });

                if (containerProducts.length >= 2) {
                    console.log(`✅ 容器分析成功：提取到 ${containerProducts.length} 個商品`);
                    break; // 成功找到，停止嘗試其他選擇器
                }
            }
        }

        // 如果容器分析成功且商品數量足夠，直接返回
        if (containerProducts.length >= 3) {
            console.log(`🎯 使用容器分析結果：${containerProducts.length} 個商品`);
            return {
                success: true,
                products: containerProducts,
                totalFound: containerProducts.length,
                isOnePage: true,
                method: 'container_analysis'
            };
        }

        // ========================================
        // 策略 1：用 Cheerio 直接從 HTML 解析所有圖片 URL（備用）
        // ========================================
        const allImages = [];

        // 找到所有可能是商品圖片的 img 標籤（支援多種懶加載屬性）
        $('img').each((_, img) => {
            const $img = $(img);
            // 嘗試多種圖片來源屬性
            const src = $img.attr('src')
                || $img.attr('data-src')
                || $img.attr('data-lazy-src')
                || $img.attr('data-original')
                || $img.attr('data-lazy')
                || $img.attr('loading') === 'lazy' && $img.attr('src')
                || ($img.attr('srcset') && $img.attr('srcset').split(',')[0].trim().split(' ')[0]);

            if (src && !src.includes('logo') && !src.includes('icon') && !src.includes('banner')
                && !src.includes('placeholder') && !src.includes('loading') && !src.includes('spinner')
                && src.length > 10) {
                const fullUrl = ensureFullUrl(src, baseUrl);
                if (fullUrl && !allImages.includes(fullUrl)) {
                    allImages.push(fullUrl);
                }
            }
        });

        // 也檢查 CSS 背景圖片（常見於商品卡片）
        $('[style*="background"]').each((_, el) => {
            const style = $(el).attr('style');
            const match = style.match(/url\(['"]?([^'"\)\s]+)['"]?\)/);
            if (match && match[1]) {
                const src = match[1];
                if (!src.includes('logo') && !src.includes('icon') && src.length > 10) {
                    const fullUrl = ensureFullUrl(src, baseUrl);
                    if (fullUrl && !allImages.includes(fullUrl)) {
                        allImages.push(fullUrl);
                    }
                }
            }
        });

        // 檢查 picture 元素中的 source
        $('picture source').each((_, source) => {
            const srcset = $(source).attr('srcset');
            if (srcset) {
                const src = srcset.split(',')[0].trim().split(' ')[0];
                if (src && src.length > 10) {
                    const fullUrl = ensureFullUrl(src, baseUrl);
                    if (fullUrl && !allImages.includes(fullUrl)) {
                        allImages.push(fullUrl);
                    }
                }
            }
        });

        console.log(`🖼️ Cheerio 找到 ${allImages.length} 個可能的商品圖片`);

        // ========================================
        // 策略 2：用 AI 提取商品名稱和價格
        // ========================================
        const parts = [
            { text: ONE_PAGE_PRODUCT_EXTRACTOR_PROMPT },
            { text: `\n\n網站基礎 URL: ${baseUrl}` }
        ];

        // 添加截圖
        if (screenshot) {
            parts.push({
                inlineData: {
                    mimeType: 'image/png',
                    data: screenshot.toString('base64')
                }
            });
        }

        // 添加 HTML（增加長度以包含更多商品資訊）
        const trimmedHtml = html.substring(0, 80000);
        parts.push({
            text: `\n\nHTML 內容:\n${trimmedHtml}`
        });

        const result = await model.generateContent(parts);
        const response = await result.response;
        const text = response.text();

        // 解析 JSON 回應
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('AI 回應格式錯誤');
        }

        const parsed = JSON.parse(jsonMatch[0]);

        // ========================================
        // 策略 3：合併 AI 結果與 Cheerio 圖片
        // 優先使用 Cheerio 按順序分配圖片（更可靠）
        // ========================================
        const products = (parsed.products || []).map((p, index) => {
            // 方案 1：優先使用 Cheerio 按順序分配的圖片
            let imageUrl = '';

            // 如果 Cheerio 找到的圖片數量 >= 商品數量，按順序分配
            if (allImages.length >= (parsed.products || []).length) {
                imageUrl = allImages[index] || '';
            }
            // 否則，先嘗試用 AI 的圖片
            if (!imageUrl && p.imageUrl) {
                imageUrl = ensureFullUrl(p.imageUrl, baseUrl);
            }
            // 最後回退到 Cheerio（可能順序不對，但至少有圖）
            if (!imageUrl && allImages[index]) {
                imageUrl = allImages[index];
            }
            // 如果還是沒有，嘗試用第一張圖作為佔位（總比沒有好）
            // 注意：這只用於顯示，不是最佳解決方案
            // if (!imageUrl && allImages.length > 0) {
            //     imageUrl = allImages[0];
            // }

            return {
                storeName,  // 添加商店名稱
                productId: `onepage_${index + 1}`,
                productName: p.productName || '未知商品',
                currentPrice: p.currentPrice || '',
                originalPrice: p.originalPrice || '',
                imageUrl: imageUrl,
                productUrl: baseUrl
            };
        });

        console.log(`📦 一頁式商店：AI 提取到 ${products.length} 個商品`);

        // 補充：如果圖片數量比商品多，可能有遺漏
        if (allImages.length > products.length) {
            console.log(`⚠️ 警告：找到 ${allImages.length} 張圖片但只有 ${products.length} 個商品`);
        }

        return {
            success: true,
            products,
            totalFound: parsed.totalFound || products.length,
            isOnePage: true
        };

    } catch (error) {
        console.error('❌ 一頁式商店商品提取錯誤:', error.message);
        return {
            success: false,
            products: [],
            totalFound: 0,
            isOnePage: true,
            error: error.message
        };
    }
}

/**
 * 確保 URL 是完整的
 */
function ensureFullUrl(url, baseUrl) {
    if (!url) return '';
    if (url.startsWith('http')) return url;
    if (url.startsWith('//')) return 'https:' + url;
    if (url.startsWith('/')) return baseUrl + url;
    return baseUrl + '/' + url;
}

module.exports = {
    detectPageType,
    extractProductLinks,
    extractProductsFromOnePage,
    PAGE_TYPES
};
