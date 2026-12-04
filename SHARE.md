# 把 Bokun 頁面分享給朋友

這份是給網站主人自己做的清單。寫這份程式的人**沒有**你的 Vercel、GitHub 設定權限，也**沒有**你的 Bokun 金鑰，所以不能替你按部署。下面每一步都要你自己做。

## 這次怎麼放資料

你電腦上的 `data/bokun.db` 不會跟著網站上去。Vercel 是暫存的主機，本機那個 SQLite 檔一換機器就沒了。

分享出去的網站**不開資料庫帳號**。它用你已經有的 Bokun 金鑰，在伺服器上**只讀**向 Bokun 要訂單，然後把結果暫存大約一小時。朋友看到的是這份暫存。網址上沒有「同步」按鈕，`/api/bokun/sync` 會直接顯示找不到頁面，沒有人可以從網路上改你的資料。

沒有另外申請 Turso 或 Neon 的原因：你的訂單大約一百筆，再去開一個資料庫、還要記得自己按同步，步驟比較多。代價是：

- 快取過期後，第一個打開頁面的人可能要等幾秒（訂單變多、或 Bokun 很慢時，可能更久）。
- Bokun 如果當機，頁面會暫時載入失敗，過一陣子再試就好。
- 數字最多會晚大約一小時，不是每一秒都是最新的。

你自己的電腦完全照舊：不要設定 `SHARE_MODE`。`npm run dev`、`npm run sync:bokun`、`data/bokun.db` 都跟以前一樣。

## 你要做的事

1. 用 GitHub 註冊一個免費的 [Vercel](https://vercel.com/signup) 帳號（用登入 GitHub 那顆按鈕）。
2. 先把這個 Pull Request 合併到 `main`（或請會用 GitHub 的人幫你合併）。
3. 在 Vercel 按 **Add New → Project**，選這個 GitHub repo。
4. **先不要按 Deploy。** 打開 **Environment Variables**，把下面「必填」的變數貼進去。Production 跟 Preview 都要設，不然預覽網址會變成整站公開。
5. 確認 `SHARE_MODE` 的值是 `1`。沒設的話，廣告、GA4、租車、商店那些頁面會跟 Bokun 一起公開。
6. 再按 Deploy。改過任何變數之後，要再按一次 **Redeploy**，新的值才會生效。
7. 部署完成後，用瀏覽器打開  
   `https://你的網址.vercel.app/bokun?key=你設的那組密碼`  
   看得到訂單頁、網址列上的 `key` 會被拿掉，就代表成功。把**完整的那條帶 key 的網址**傳給朋友。沒有這條連結的人只會看到找不到頁面。

## 環境變數

| 變數 | 分享站 | 說明 |
|---|---|---|
| `SHARE_MODE` | 必填，填 `1` | 打開之後，整站只剩 `/bokun` 跟它要用的兩個讀取 API |
| `BOKUN_SHARE_TOKEN` | 必填 | 你自己編的長密碼，就是網址上的 `key`。不要貼到公開的地方 |
| `BOKUN_ACCESS_KEY` | 必填 | 跟你電腦 `.env.local` 裡的同一組。只填在 Vercel，不要寫進 GitHub |
| `BOKUN_SECRET_KEY` | 必填 | 同上 |
| `BOKUN_HOST` | 可不填 | 沒填就用 `https://api.bokun.io` |
| `BOKUN_CACHE_SECONDS` | 可不填 | 暫存幾秒。沒填是 `3600`（一小時）。不要低於 60 |
| `BOKUN_LOOKBACK_YEARS` | 可不填 | 往回抓幾年。沒填是 `3`，跟你本機 `npm run sync:bokun` 一樣 |
| `FB_ACCESS_TOKEN` | 可不填 | 只有想在月度表看到阿拉斯加廣告花費才要填。不填的話，訂單數字還在，廣告那一欄會寫「暫時無法顯示」 |
| `FB_API_VERSION` | 可不填 | 沒填是 `v21.0` |
| `USD_TO_TWD_RATE` | 可不填 | 美元換台幣，沒填是 `30`。只影響月度表的換算 |

不要把 `GA4_*`、`MEEPSHOP_*`、`HQRENTAL_*`、`FB_AD_ACCOUNT_ID` 放到這個分享站。那些是別的頁面用的，這個站用不到。

變數名稱的空範本在 `.env.example`（裡面沒有真的金鑰）。

## 怎麼產生那組密碼

在你電腦的終端機貼這一行，會印出一組亂碼：

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

把印出來的字貼進 Vercel 的 `BOKUN_SHARE_TOKEN`。分享連結就是：

```text
https://<你的 vercel 網域>/bokun?key=<剛剛那組亂碼>
```

朋友第一次打開後，瀏覽器會記住 30 天（一個 httpOnly cookie），之後直接開 `/bokun` 也可以。這條連結等於密碼：不要發在公開社團或截圖把 `key=` 後面露出來。

想換密碼：在 Vercel 改 `BOKUN_SHARE_TOKEN`，Redeploy，舊連結就失效。

## 本機

`.env.local` **不要**加 `SHARE_MODE`，也**不要**加 `BOKUN_SHARE_TOKEN`。  
本機還是：`npm run dev`，更新資料用頁面上的「更新資料」或 `npm run sync:bokun`。

## 部署後自己檢查一次

- 打開首頁 `/` → 應該是找不到頁面，不是中控台。
- 打開 `/hq-rental`、`/GA4` → 同樣是找不到。
- 打開 `/bokun`（網址沒有 key、也沒開過正確連結）→ 找不到。
- 用帶 key 的連結 → 看得到「Bokun 旅遊分析」，上面沒有其他分頁，也沒有「更新資料」按鈕。
- 朋友不需要 Bokun 帳號。

## 我做不到的

不能替你建立 Vercel 帳號、不能替你按 Deploy、不能把金鑰填進你的專案。合併之後照這份清單做才會上線。
