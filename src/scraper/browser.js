/**
 * Playwright 瀏覽器管理模組
 * 單例模式，重複使用瀏覽器實例
 */

const { chromium } = require('playwright');

let browser = null;

/**
 * 初始化瀏覽器
 */
async function initBrowser() {
    if (!browser) {
        browser = await chromium.launch({
            headless: true, // 無頭模式
            args: [
                '--disable-blink-features=AutomationControlled',
                '--no-sandbox',
                '--disable-setuid-sandbox'
            ]
        });
        console.log('🌐 瀏覽器已啟動');
    }
    return browser;
}

/**
 * 取得新頁面
 */
async function getPage() {
    if (!browser) {
        await initBrowser();
    }

    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        viewport: { width: 1920, height: 1080 },
        locale: 'zh-TW'
    });

    const page = await context.newPage();

    // 設定較長的超時時間
    page.setDefaultTimeout(30000);

    return page;
}

/**
 * 關閉瀏覽器
 */
async function closeBrowser() {
    if (browser) {
        await browser.close();
        browser = null;
        console.log('🌐 瀏覽器已關閉');
    }
}

module.exports = {
    initBrowser,
    getPage,
    closeBrowser
};
