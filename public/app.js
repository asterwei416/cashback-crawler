/**
 * 批量商品抓取工具 - 前端邏輯
 * 支援智慧型 URL 分析、分類選擇與商品選擇
 * 整合 AI 智慧識別功能
 */

// DOM 元素
const urlInput = document.getElementById('url-input');
const pasteBtn = document.getElementById('paste-btn');
const startBtn = document.getElementById('start-btn');
const categorySection = document.getElementById('category-section');
const categoryList = document.getElementById('category-list');
const selectAllBtn = document.getElementById('select-all-btn');
const deselectAllBtn = document.getElementById('deselect-all-btn');
const scrapeSelectedBtn = document.getElementById('scrape-selected-btn');
const selectedCountSpan = document.getElementById('selected-count');
const progressSection = document.getElementById('progress-section');
const resultSection = document.getElementById('result-section');
const errorSection = document.getElementById('error-section');

// AI 相關元素
const apiKeyInput = document.getElementById('api-key-input');
const toggleKeyBtn = document.getElementById('toggle-key-btn');
const aiStatus = document.getElementById('ai-status');
const aiLogContainer = document.getElementById('ai-log-container');
const aiLog = document.getElementById('ai-log');
const toggleAiLogBtn = document.getElementById('toggle-ai-log-btn');

// 進度相關元素
const statusIndicator = document.getElementById('status-indicator');
const statusText = document.getElementById('status-text');
const progressPercent = document.getElementById('progress-percent');
const progressBar = document.getElementById('progress-bar');
const currentCount = document.getElementById('current-count');
const totalCount = document.getElementById('total-count');
const taskMessage = document.getElementById('task-message');

// 結果相關元素
const resultCount = document.getElementById('result-count');
const downloadBtn = document.getElementById('download-btn');
const newTaskBtn = document.getElementById('new-task-btn');

// 商品選擇相關元素
const productList = document.getElementById('product-list');
const productSelectAllBtn = document.getElementById('product-select-all');
const productDeselectAllBtn = document.getElementById('product-deselect-all');
const productSelectedCountSpan = document.getElementById('product-selected-count');

// 錯誤相關元素
const errorMessage = document.getElementById('error-message');
const retryBtn = document.getElementById('retry-btn');

// URL 歷史記錄相關元素
const urlHistoryList = document.getElementById('url-history-list');
const clearHistoryBtn = document.getElementById('clear-history-btn');

// 狀態變數
let currentTaskId = null;
let pollInterval = null;
let detectedCategories = [];
let fetchedProducts = [];

// localStorage keys
const API_KEY_STORAGE_KEY = 'gemini_api_key';
const URL_HISTORY_STORAGE_KEY = 'url_history';
const MAX_URL_HISTORY = 20; // 最多保存 20 個歷史記錄

/**
 * 初始化
 */
document.addEventListener('DOMContentLoaded', () => {
    // 載入儲存的 API Key
    const savedApiKey = localStorage.getItem(API_KEY_STORAGE_KEY);
    if (savedApiKey) {
        apiKeyInput.value = savedApiKey;
    }

    // 載入 URL 歷史記錄
    loadUrlHistory();

    // 綁定事件
    pasteBtn.addEventListener('click', handlePaste);
    startBtn.addEventListener('click', handleAnalyze);
    selectAllBtn.addEventListener('click', handleSelectAll);
    deselectAllBtn.addEventListener('click', handleDeselectAll);
    scrapeSelectedBtn.addEventListener('click', handleScrapeSelected);
    downloadBtn.addEventListener('click', handleDownloadSelected);
    newTaskBtn.addEventListener('click', handleNewTask);
    retryBtn.addEventListener('click', handleRetry);

    // 商品選擇按鈕
    productSelectAllBtn.addEventListener('click', handleProductSelectAll);
    productDeselectAllBtn.addEventListener('click', handleProductDeselectAll);

    // API Key 相關事件
    toggleKeyBtn.addEventListener('click', handleToggleKeyVisibility);
    apiKeyInput.addEventListener('change', handleApiKeySave);

    // URL 歷史記錄事件
    clearHistoryBtn.addEventListener('click', handleClearUrlHistory);

    // AI 日誌切換事件
    toggleAiLogBtn.addEventListener('click', handleToggleAiLog);

    // Enter 鍵觸發分析
    urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            handleAnalyze();
        }
    });
});

/**
 * 切換 API Key 顯示/隱藏
 */
function handleToggleKeyVisibility() {
    if (apiKeyInput.type === 'password') {
        apiKeyInput.type = 'text';
        toggleKeyBtn.textContent = '🙈';
    } else {
        apiKeyInput.type = 'password';
        toggleKeyBtn.textContent = '👁️';
    }
}

/**
 * 儲存 API Key 到 localStorage
 */
function handleApiKeySave() {
    const key = apiKeyInput.value.trim();
    if (key) {
        localStorage.setItem(API_KEY_STORAGE_KEY, key);
    } else {
        localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
}

// ========================================
// AI 日誌相關函數
// ========================================

/**
 * 切換 AI 日誌顯示
 */
function handleToggleAiLog() {
    aiLogContainer.classList.toggle('hidden');
    toggleAiLogBtn.textContent = aiLogContainer.classList.contains('hidden') ? '📋' : '📕';
}

/**
 * 添加 AI 日誌條目
 */
function addAiLog(message, type = 'info') {
    const time = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry = document.createElement('div');
    entry.className = 'log-entry';
    entry.innerHTML = `<span class="log-time">[${time}]</span><span class="log-${type}">${escapeHtml(message)}</span>`;
    aiLog.appendChild(entry);
    // 自動捲動到底部
    aiLog.scrollTop = aiLog.scrollHeight;
}

/**
 * 清除 AI 日誌
 */
function clearAiLog() {
    aiLog.innerHTML = '';
}

// ========================================
// URL 歷史記錄相關函數
// ========================================

/**
 * 載入 URL 歷史記錄到 datalist
 */
function loadUrlHistory() {
    const history = getUrlHistory();
    urlHistoryList.innerHTML = '';

    history.forEach(url => {
        const option = document.createElement('option');
        option.value = url;
        urlHistoryList.appendChild(option);
    });
}

/**
 * 從 localStorage 取得 URL 歷史記錄
 */
function getUrlHistory() {
    try {
        const history = localStorage.getItem(URL_HISTORY_STORAGE_KEY);
        return history ? JSON.parse(history) : [];
    } catch {
        return [];
    }
}

/**
 * 儲存 URL 到歷史記錄
 */
function saveUrlToHistory(url) {
    let history = getUrlHistory();

    // 移除重複項（如果已存在則移到最前面）
    history = history.filter(item => item !== url);

    // 添加到最前面
    history.unshift(url);

    // 限制最大數量
    if (history.length > MAX_URL_HISTORY) {
        history = history.slice(0, MAX_URL_HISTORY);
    }

    // 儲存
    localStorage.setItem(URL_HISTORY_STORAGE_KEY, JSON.stringify(history));

    // 更新 datalist
    loadUrlHistory();
}

/**
 * 清除 URL 歷史記錄
 */
function handleClearUrlHistory() {
    if (confirm('確定要清除所有 URL 歷史記錄嗎？')) {
        localStorage.removeItem(URL_HISTORY_STORAGE_KEY);
        loadUrlHistory();
        console.log('✅ URL 歷史記錄已清除');
    }
}

/**
 * 貼上剪貼簿內容
 */
async function handlePaste() {
    try {
        const text = await navigator.clipboard.readText();
        urlInput.value = text;
        urlInput.focus();
    } catch (err) {
        console.error('無法讀取剪貼簿:', err);
    }
}

/**
 * 分析 URL（智慧識別）
 */
async function handleAnalyze() {
    const url = urlInput.value.trim();
    const apiKey = apiKeyInput.value.trim();

    if (!url) {
        showError('請輸入網址');
        return;
    }

    // 儲存 URL 到歷史記錄
    saveUrlToHistory(url);

    // 更新 UI
    startBtn.disabled = true;
    startBtn.innerHTML = '<span class="btn-icon">⏳</span> 分析中...';
    hideAllSections();

    // 如果有 API Key，顯示 AI 分析狀態和日誌
    if (apiKey) {
        aiStatus.classList.remove('hidden');
        clearAiLog();
        aiLogContainer.classList.remove('hidden'); // 預設展開日誌
        toggleAiLogBtn.textContent = '📕';
        addAiLog(`開始分析網址: ${url}`, 'info');
    }

    try {
        addAiLog('正在連接伺服器...', 'info');
        const response = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, apiKey })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || '分析失敗');
        }

        handleAnalyzeResult(data);

    } catch (err) {
        addAiLog(`錯誤: ${err.message}`, 'error');
        showError(err.message);
    } finally {
        startBtn.disabled = false;
        startBtn.innerHTML = '<span class="btn-icon">🔍</span> 分析網址';
        // 不隱藏 AI 狀態，讓用戶可以看到日誌
    }
}

/**
 * 處理分析結果
 */
function handleAnalyzeResult(result) {
    console.log('分析結果:', result);

    // 輸出 AI 分析詳情到日誌
    addAiLog('=== 分析結果 ===', 'success');
    addAiLog(`頁面類型: ${result.urlType || '未知'}`, 'info');

    if (result.message) {
        addAiLog(`訊息: ${result.message}`, 'info');
    }

    // 如果有 AI 分析結果，顯示詳細資訊
    if (result.aiAnalysis) {
        addAiLog(`AI 頁面識別: ${result.aiAnalysis.pageType} (信心度: ${Math.round((result.aiAnalysis.confidence || 0) * 100)}%)`, 'info');
        if (result.aiAnalysis.reason) {
            addAiLog(`判斷理由: ${result.aiAnalysis.reason}`, 'info');
        }
    }

    // 如果使用了容器分析
    if (result.extractionMethod) {
        addAiLog(`提取方法: ${result.extractionMethod}`, 'info');
    }

    // 優先處理一頁式商店的直接提取結果
    if (result.isOnePage && result.aiExtractedProducts && result.aiExtractedProducts.length > 0) {
        addAiLog(`🏪 一頁式商店：AI 直接提取到 ${result.aiExtractedProducts.length} 個商品`, 'success');

        // 輸出前 3 個商品的詳情作為範例
        result.aiExtractedProducts.slice(0, 3).forEach((p, i) => {
            addAiLog(`  商品 ${i + 1}: ${p.productName.substring(0, 30)}... | 價格: ${p.currentPrice} | 圖片: ${p.imageUrl ? '✓' : '✗'}`, 'info');
        });
        if (result.aiExtractedProducts.length > 3) {
            addAiLog(`  ... 還有 ${result.aiExtractedProducts.length - 3} 個商品`, 'info');
        }

        displayExtractedProducts(result.aiExtractedProducts);
        return;
    }

    switch (result.urlType) {
        case 'category':
            // 分類頁面，開始抓取
            // 如果有 AI 提取的商品連結，優先使用
            if (result.aiProductUrls && result.aiProductUrls.length > 0) {
                addAiLog(`🤖 使用 AI 提取的 ${result.aiProductUrls.length} 個商品連結`, 'success');
                startScrapingWithProductUrls(result.aiProductUrls);
            } else {
                addAiLog('開始抓取分類頁商品...', 'info');
                startScraping([result.inputUrl]);
            }
            break;

        case 'product':
            // 單一商品頁面
            showError('您輸入的是單一商品頁面。請輸入商品分類頁面或首頁。');
            break;

        case 'homepage':
            if (result.categoryUrls && result.categoryUrls.length > 0) {
                showCategorySelection(result.categoryUrls);
            } else {
                showError('未在此頁面找到商品分類連結。請嘗試輸入其他頁面或直接輸入分類頁面網址。');
            }
            break;

        default:
            if (result.categoryUrls && result.categoryUrls.length > 0) {
                showCategorySelection(result.categoryUrls);
            } else if (result.aiProductUrls && result.aiProductUrls.length > 0) {
                // 有 AI 提取的商品連結但類型未知，仍可抓取
                console.log(`🤖 使用 AI 提取的 ${result.aiProductUrls.length} 個商品連結`);
                startScrapingWithProductUrls(result.aiProductUrls);
            } else {
                showError(result.message || '無法識別此網址類型。請輸入 API Key 啟用 AI 智慧分析。');
            }
    }
}

/**
 * 顯示 AI 直接提取的商品（一頁式商店用）
 */
function displayExtractedProducts(products) {
    // 儲存到全域變數
    fetchedProducts = products.map((p, index) => ({
        ...p,
        productId: p.productId || `product_${index + 1}`,
        scrapedAt: new Date().toISOString()
    }));

    // 生成假的 taskId 以便後續下載
    currentTaskId = 'onepage_' + Date.now();

    hideAllSections();
    showSection(resultSection);
    resultCount.textContent = products.length;

    // 顯示商品選擇列表
    showProductSelection(fetchedProducts);
}

/**
 * 顯示分類選擇介面
 */
function showCategorySelection(categories) {
    detectedCategories = categories;

    // 清空並重新生成列表
    categoryList.innerHTML = '';

    categories.forEach((cat, index) => {
        const item = document.createElement('label');
        item.className = 'category-item';
        item.innerHTML = `
            <input type="checkbox" data-index="${index}" checked>
            <div class="category-item-info">
                <span class="category-item-name">${escapeHtml(cat.name || '未命名分類')}</span>
                <span class="category-item-url">${escapeHtml(cat.url)}</span>
            </div>
        `;

        // 點擊切換選中狀態樣式
        const checkbox = item.querySelector('input');
        checkbox.addEventListener('change', () => {
            item.classList.toggle('selected', checkbox.checked);
            updateSelectedCount();
        });

        // 預設選中
        item.classList.add('selected');

        categoryList.appendChild(item);
    });

    updateSelectedCount();
    showSection(categorySection);
}

/**
 * 全選
 */
function handleSelectAll() {
    const checkboxes = categoryList.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach(cb => {
        cb.checked = true;
        cb.closest('.category-item').classList.add('selected');
    });
    updateSelectedCount();
}

/**
 * 取消全選
 */
function handleDeselectAll() {
    const checkboxes = categoryList.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach(cb => {
        cb.checked = false;
        cb.closest('.category-item').classList.remove('selected');
    });
    updateSelectedCount();
}

/**
 * 更新已選擇數量
 */
function updateSelectedCount() {
    const checked = categoryList.querySelectorAll('input[type="checkbox"]:checked').length;
    const total = detectedCategories.length;
    selectedCountSpan.textContent = `已選擇 ${checked} / ${total} 個分類`;
    scrapeSelectedBtn.disabled = checked === 0;
}

/**
 * 開始抓取選中的分類
 */
function handleScrapeSelected() {
    const checkboxes = categoryList.querySelectorAll('input[type="checkbox"]:checked');
    const selectedUrls = Array.from(checkboxes).map(cb => {
        const index = parseInt(cb.dataset.index, 10);
        return detectedCategories[index].url;
    });

    if (selectedUrls.length === 0) {
        showError('請至少選擇一個分類');
        return;
    }

    startScraping(selectedUrls);
}

/**
 * 開始抓取任務（傳統模式 - 使用分類 URL）
 */
async function startScraping(urls) {
    hideAllSections();
    showSection(progressSection);
    updateProgress({
        status: 'pending',
        progress: 0,
        message: '正在建立任務...'
    });

    try {
        const response = await fetch('/api/scrape', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ urls })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || '請求失敗');
        }

        currentTaskId = data.taskId;
        startPolling();

    } catch (err) {
        showError(err.message);
    }
}

/**
 * 開始抓取任務（AI 模式 - 直接使用商品連結）
 */
async function startScrapingWithProductUrls(productUrls) {
    hideAllSections();
    showSection(progressSection);
    updateProgress({
        status: 'pending',
        progress: 0,
        message: `AI 找到 ${productUrls.length} 個商品，正在建立任務...`
    });

    try {
        const response = await fetch('/api/scrape', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ productUrls })  // 傳送 productUrls 而非 urls
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || '請求失敗');
        }

        currentTaskId = data.taskId;
        startPolling();

    } catch (err) {
        showError(err.message);
    }
}

/**
 * 開始輪詢任務狀態
 */
function startPolling() {
    if (pollInterval) {
        clearInterval(pollInterval);
    }

    pollInterval = setInterval(async () => {
        try {
            const response = await fetch(`/api/status/${currentTaskId}`);
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || '查詢失敗');
            }

            updateProgress(data);

            if (data.status === 'completed') {
                stopPolling();
                await fetchAndShowProducts();
            } else if (data.status === 'error') {
                stopPolling();
                showError(data.error || '抓取過程發生錯誤');
            }

        } catch (err) {
            console.error('輪詢錯誤:', err);
        }
    }, 1000);
}

/**
 * 停止輪詢
 */
function stopPolling() {
    if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
    }
}

/**
 * 更新進度顯示
 */
function updateProgress(data) {
    statusIndicator.className = 'status-indicator';
    if (data.status === 'running') {
        statusIndicator.classList.add('running');
    } else if (data.status === 'completed') {
        statusIndicator.classList.add('completed');
    } else if (data.status === 'error') {
        statusIndicator.classList.add('error');
    }

    statusText.textContent = getStatusText(data.status);
    progressPercent.textContent = `${data.progress || 0}%`;
    progressBar.style.width = `${data.progress || 0}%`;
    currentCount.textContent = data.current || 0;
    totalCount.textContent = data.total || 0;
    taskMessage.textContent = data.message || '處理中...';
}

/**
 * 取得狀態文字
 */
function getStatusText(status) {
    const statusMap = {
        'pending': '準備中',
        'running': '抓取中',
        'completed': '已完成',
        'error': '發生錯誤'
    };
    return statusMap[status] || status;
}

/**
 * 取得並顯示商品列表
 */
async function fetchAndShowProducts() {
    try {
        const response = await fetch(`/api/products/${currentTaskId}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || '取得商品列表失敗');
        }

        fetchedProducts = data.products;
        showProductSelection(fetchedProducts);

    } catch (err) {
        console.error('取得商品列表錯誤:', err);
        showError(err.message);
    }
}

/**
 * 顯示商品選擇介面
 */
function showProductSelection(products) {
    hideAllSections();
    showSection(resultSection);

    resultCount.textContent = products.length;
    productList.innerHTML = '';

    products.forEach((product, index) => {
        const item = document.createElement('label');
        item.className = 'product-item selected';
        item.innerHTML = `
            <input type="checkbox" data-id="${product.id}" checked>
            <img class="product-thumb" src="${escapeHtml(product.imageUrl || '')}" alt="" onerror="this.style.display='none'">
            <div class="product-info">
                <span class="product-name">${escapeHtml(product.productName || '未命名商品')}</span>
                <span class="product-price">${escapeHtml(product.currentPrice || product.originalPrice || '價格未知')}</span>
            </div>
        `;

        const checkbox = item.querySelector('input');
        checkbox.addEventListener('change', () => {
            item.classList.toggle('selected', checkbox.checked);
            updateProductSelectedCount();
        });

        productList.appendChild(item);
    });

    updateProductSelectedCount();
}

/**
 * 商品全選
 */
function handleProductSelectAll() {
    const checkboxes = productList.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach(cb => {
        cb.checked = true;
        cb.closest('.product-item').classList.add('selected');
    });
    updateProductSelectedCount();
}

/**
 * 商品取消全選
 */
function handleProductDeselectAll() {
    const checkboxes = productList.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach(cb => {
        cb.checked = false;
        cb.closest('.product-item').classList.remove('selected');
    });
    updateProductSelectedCount();
}

/**
 * 更新商品已選擇數量
 */
function updateProductSelectedCount() {
    const checked = productList.querySelectorAll('input[type="checkbox"]:checked').length;
    const total = fetchedProducts.length;
    productSelectedCountSpan.textContent = `已選擇 ${checked} / ${total} 個商品`;
    downloadBtn.disabled = checked === 0;
}

/**
 * 下載選中的商品
 */
async function handleDownloadSelected() {
    const checkboxes = productList.querySelectorAll('input[type="checkbox"]:checked');

    if (checkboxes.length === 0) {
        showError('請至少選擇一個商品');
        return;
    }

    downloadBtn.disabled = true;
    downloadBtn.innerHTML = '<span class="btn-icon">⏳</span> 準備下載...';

    try {
        // 檢查是否為一頁式商店（前端直接提取的資料）
        if (currentTaskId && currentTaskId.startsWith('onepage_')) {
            // 一頁式商店：從前端資料直接生成 CSV
            const selectedIndices = Array.from(checkboxes).map(cb => parseInt(cb.dataset.id, 10));
            const selectedProducts = fetchedProducts.filter((_, index) =>
                selectedIndices.includes(index) || checkboxes[index]?.checked
            );

            // 直接下載選中的商品
            downloadCSVFromProducts(selectedProducts.length > 0 ? selectedProducts : fetchedProducts);

        } else {
            // 傳統模式：從後端下載
            const selectedIds = Array.from(checkboxes).map(cb => parseInt(cb.dataset.id, 10));

            const response = await fetch(`/api/download-selected/${currentTaskId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ selectedIds })
            });

            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || '下載失敗');
            }

            // 取得檔案並下載
            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `products_selected_${selectedIds.length}.csv`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            a.remove();
        }

    } catch (err) {
        console.error('下載錯誤:', err);
        alert('下載失敗: ' + err.message);
    } finally {
        downloadBtn.disabled = false;
        downloadBtn.innerHTML = '<span class="btn-icon">📥</span> 下載選中的商品';
    }
}

/**
 * 從商品資料直接生成 CSV 並下載（一頁式商店用）
 */
function downloadCSVFromProducts(products) {
    // CSV 標頭（與後端 csvExporter.js 保持一致）
    const headers = ['商店名稱', '商品編號', '商品名稱', '原價', '售價', '圖片網址', '商品網址', '抓取時間'];

    // CSV 內容
    const rows = products.map(p => [
        p.storeName || '未知商店',
        p.productId || '',
        (p.productName || '').replace(/"/g, '""'),
        p.originalPrice || '',
        p.currentPrice || '',
        p.imageUrl || '',
        p.productUrl || '',
        p.scrapedAt || new Date().toISOString()
    ]);

    // 組合 CSV（加入 BOM 確保中文正確顯示）
    const BOM = '\uFEFF';
    const csvContent = BOM + [
        headers.join(','),
        ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
    ].join('\n');

    // 下載
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `products_onepage_${products.length}.csv`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();

    console.log(`✅ 已下載 ${products.length} 個商品`);
}

/**
 * 顯示錯誤
 */
function showError(message) {
    hideAllSections();
    showSection(errorSection);
    errorMessage.textContent = message;
}

/**
 * 開始新任務
 */
function handleNewTask() {
    currentTaskId = null;
    detectedCategories = [];
    fetchedProducts = [];
    urlInput.value = '';
    hideAllSections();
    urlInput.focus();
}

/**
 * 重試
 */
function handleRetry() {
    hideAllSections();
    if (urlInput.value.trim()) {
        handleAnalyze();
    }
}

/**
 * 隱藏所有區塊
 */
function hideAllSections() {
    categorySection.classList.add('hidden');
    progressSection.classList.add('hidden');
    resultSection.classList.add('hidden');
    errorSection.classList.add('hidden');
}

/**
 * 顯示指定區塊
 */
function showSection(section) {
    section.classList.remove('hidden');
}

/**
 * HTML 轉義
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
