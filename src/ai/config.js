/**
 * AI 設定檔
 * 集中管理所有 AI 相關的 Prompt 模板與參數
 */

// Gemini 模型設定
const AI_CONFIG = {
  model: 'gemini-2.0-flash',
  maxOutputTokens: 8192,  // 增加輸出限制，確保能輸出所有商品連結
  temperature: 0.1  // 低溫度確保輸出穩定
};

// 頁面類型常數
const PAGE_TYPES = {
  HAS_PRODUCTS: 'has_products',         // 頁面上有可購買的商品
  NO_PRODUCTS: 'no_products',           // 沒有商品，但可能有連結通往商品頁
  PRODUCT_DETAIL: 'product_detail',     // 商品詳情頁（單一商品）
  NOT_ECOMMERCE: 'not_ecommerce'        // 非電商頁面
};

// 頁面偵測 Prompt（內容導向，不依賴 URL）
const PAGE_DETECTOR_PROMPT = `你是一個專業的電商網頁分析專家。請分析這個網頁的「內容」來判斷頁面類型。

**重要：不要依賴 URL 模式來判斷，請直接分析頁面視覺內容和 HTML 結構。**

你的任務是判斷：這個頁面上**是否有可供購買的商品**？

判斷標準：
1. **has_products** - 頁面上有多個可購買的商品
   - 有商品卡片/商品網格
   - 每個商品有名稱和價格
   - 有「加入購物車」或「立即購買」按鈕
   - 有商品圖片縮圖列表

2. **product_detail** - 這是單一商品的詳情頁
   - 顯示一個商品的大圖
   - 有詳細規格、描述
   - 有數量選擇和購買按鈕

3. **no_products** - 頁面上沒有商品，但這是電商網站
   - 是品牌介紹頁/首頁
   - 有導航選單連向商店/分類
   - 有輪播 Banner 但沒有可購買商品

4. **not_ecommerce** - 這不是電商頁面
   - 是部落格、文章、登入頁等

請嚴格按照以下 JSON 格式回覆，不要加任何額外文字：
{
  "pageType": "has_products/product_detail/no_products/not_ecommerce",
  "confidence": 0.95,
  "reason": "判斷依據的簡短說明",
  "productCount": 0,
  "suggestedLinks": ["如果是 no_products，列出頁面上最可能通往商品頁的連結（最多5個）"]
}`;

// 欄位提取 Prompt
const FIELD_EXTRACTOR_PROMPT = `你是一個專業的電商網頁資料提取專家。請從這個商品頁面的 HTML 內容中提取商品資訊。

你需要提取以下欄位：
1. **productId** - 商品編號（從 URL 或頁面內容中提取）
2. **productName** - 商品名稱（通常在 h1 或 og:title）
3. **originalPrice** - 原價（可能有刪除線樣式）
4. **currentPrice** - 售價/特價
5. **imageUrl** - 商品主圖網址
6. **images** - 所有商品圖片網址的陣列（包含主圖和縮圖）

請嚴格按照以下 JSON 格式回覆，不要加任何額外文字：
{
  "productId": "商品編號",
  "productName": "商品名稱",
  "originalPrice": "$xxx 或空字串",
  "currentPrice": "$xxx",
  "imageUrl": "完整主圖網址",
  "images": ["完整圖片網址1", "完整圖片網址2"]
}

提示：
- 價格請保留貨幣符號（如 $、NT$）
- 如果找不到某個欄位，請使用空字串 ""
- 圖片網址請確保是完整的 URL（http:// 或 https:// 開頭）
- images 陣列應包含所有找到的商品圖片`;

// 商品連結提取 Prompt（強化版：禁止幻覺）
const PRODUCT_LINK_EXTRACTOR_PROMPT = `你是一個專業的電商網頁分析專家。你的任務是從 HTML 中**精確提取**已存在的商品連結。

**重要警告：禁止幻覺！**
- 你必須**只提取 HTML 中實際存在的 href 值**
- **嚴禁**根據商品名稱推測或編造 URL
- 如果 HTML 中有 href="/product/leede-cat-xxx/"，你就只能返回這個精確的值
- 絕對不能自己「創造」或「猜測」URL 路徑

你的任務：
1. 搜尋 HTML 中所有 <a> 標籤
2. 找出 href 屬性中包含 /product/ 或 /products/ 或 /item/ 的連結
3. **原封不動**返回這些 href 值

範例：
如果 HTML 中有：<a href="/product/leede-cat-abc123/">商品名</a>
你必須返回："/product/leede-cat-abc123/"（完全相同，不可修改）

請嚴格按照以下 JSON 格式回覆：
{
  "productUrls": ["從 HTML 中精確提取的 href 值"],
  "totalFound": 10,
  "extractionMethod": "從 <a> 標籤的 href 屬性精確提取"
}

再次強調：
- 只返回 HTML 中**實際存在**的連結
- **絕對禁止**編造、推測或修改 URL
- 如果找不到商品連結，就返回空陣列`;

// 一頁式商店商品提取 Prompt（強化版：圖片提取）
const ONE_PAGE_PRODUCT_EXTRACTOR_PROMPT = `你是一個專業的電商網頁資料提取專家。這是一個「一頁式商店」頁面，所有商品都在同一個頁面上顯示。

你的任務：
從這個頁面的 HTML 和截圖中，提取 **所有** 商品的資訊。

**重要：每個商品都必須有獨立的圖片 URL！**

對於每一個商品，你需要提取：
1. **productName** - 商品名稱（完整名稱）
2. **currentPrice** - 售價（保留貨幣符號如 NT$、$）
3. **originalPrice** - 原價（如果有的話）
4. **imageUrl** - 商品圖片網址（完整 URL）

**圖片提取指南（非常重要）：**
- 每個商品卡片都會有一個獨立的商品圖片
- 圖片通常在 <img> 標籤中
- 注意！有些網站使用「懶加載」(lazy loading)，圖片 URL 可能在：
  - src 屬性
  - data-src 屬性
  - data-lazy 屬性
  - data-original 屬性
  - srcset 屬性（取第一個 URL）
- 優先使用 data-src 或 data-lazy 的值（這通常是真正的圖片 URL）
- 如果 src 是空的或是 placeholder，請檢查其他屬性
- 每個商品的圖片 URL 都應該不同，不要重複使用同一個圖片 URL

請嚴格按照以下 JSON 格式回覆：
{
  "products": [
    {
      "productName": "商品名稱",
      "currentPrice": "NT$xxx",
      "originalPrice": "NT$xxx 或空字串",
      "imageUrl": "完整圖片網址（必須是完整 URL，以 http:// 或 https:// 開頭）"
    }
  ],
  "totalFound": 25,
  "pageType": "one_page_store"
}

注意：
- 必須返回所有找到的商品，不要遺漏
- 每個商品都必須有不同的 imageUrl
- 如果真的找不到圖片，使用空字串 ""
- 如果找不到原價，使用空字串 ""`;

module.exports = {
  AI_CONFIG,
  PAGE_TYPES,
  PAGE_DETECTOR_PROMPT,
  FIELD_EXTRACTOR_PROMPT,
  PRODUCT_LINK_EXTRACTOR_PROMPT,
  ONE_PAGE_PRODUCT_EXTRACTOR_PROMPT
};
