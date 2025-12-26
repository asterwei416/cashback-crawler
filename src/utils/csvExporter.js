/**
 * CSV 匯出工具模組
 * 將商品資料匯出為 CSV 檔案
 */

const { createObjectCsvWriter } = require('csv-writer');
const path = require('path');
const fs = require('fs');

// CSV 欄位定義
const CSV_HEADERS = [
    { id: 'storeName', title: '商店名稱' },
    { id: 'productId', title: '商品ID' },
    { id: 'productName', title: '商品名稱' },
    { id: 'originalPrice', title: '原價' },
    { id: 'currentPrice', title: '售價' },
    { id: 'productUrl', title: '商品連結' },
    { id: 'imageUrl', title: '圖片連結' },
    { id: 'scrapedAt', title: '抓取時間' }
];

/**
 * 匯出商品資料為 CSV
 * @param {Array<Object>} products - 商品資料陣列
 * @param {string} taskId - 任務 ID
 * @returns {Promise<string>} - CSV 檔案路徑
 */
async function exportToCSV(products, taskId) {
    // 確保輸出目錄存在
    const outputDir = path.join(__dirname, '../../output');
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    // 生成檔案名稱
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
    const filename = `products_${timestamp}_${taskId.substring(0, 8)}.csv`;
    const filepath = path.join(outputDir, filename);

    // 寫入 UTF-8 BOM（讓 Excel 正確識別中文）
    fs.writeFileSync(filepath, '\ufeff', 'utf8');

    // 建立 CSV Writer
    const csvWriter = createObjectCsvWriter({
        path: filepath,
        header: CSV_HEADERS,
        append: true, // 追加模式（因為已寫入 BOM）
        encoding: 'utf8'
    });

    // 寫入資料（僅使用 imageUrl，不處理 images 陣列）
    await csvWriter.writeRecords(products);

    console.log(`📄 CSV 已匯出: ${filepath}`);
    console.log(`📊 共 ${products.length} 筆商品資料`);

    return filepath;
}

/**
 * 清理舊的 CSV 檔案（保留最近 10 個）
 */
async function cleanupOldCSVFiles() {
    const outputDir = path.join(__dirname, '../../output');

    if (!fs.existsSync(outputDir)) {
        return;
    }

    const files = fs.readdirSync(outputDir)
        .filter(f => f.endsWith('.csv'))
        .map(f => ({
            name: f,
            path: path.join(outputDir, f),
            time: fs.statSync(path.join(outputDir, f)).mtime.getTime()
        }))
        .sort((a, b) => b.time - a.time);

    // 保留最新的 10 個檔案
    const toDelete = files.slice(10);
    for (const file of toDelete) {
        fs.unlinkSync(file.path);
        console.log(`🗑️ 已刪除舊檔案: ${file.name}`);
    }
}

module.exports = {
    exportToCSV,
    cleanupOldCSVFiles
};
