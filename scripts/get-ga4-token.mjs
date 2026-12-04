#!/usr/bin/env node
/**
 * 一次性腳本：取得 GA4 OAuth refresh token
 * 執行方式：node scripts/get-ga4-token.mjs
 */

import http from "http";
import { URL } from "url";
import open from "open";

const CLIENT_ID =
  "873094094081-a73hbvsdosbrpo9hnqft202pepg5loe9.apps.googleusercontent.com";
const CLIENT_SECRET = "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";
const REDIRECT_URI = "http://localhost:3939/callback";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

const authUrl =
  `https://accounts.google.com/o/oauth2/v2/auth?` +
  `client_id=${CLIENT_ID}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  `&response_type=code` +
  `&scope=${encodeURIComponent(SCOPE)}` +
  `&access_type=offline` +
  `&prompt=consent`;

console.log("\n📋 開啟瀏覽器進行 Google 授權...\n");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:3939`);
  if (url.pathname !== "/callback") {
    res.writeHead(404);
    res.end();
    return;
  }

  const code = url.searchParams.get("code");
  if (!code) {
    res.writeHead(400);
    res.end("Missing code");
    return;
  }

  // Exchange code for tokens
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });

  const tokens = await tokenRes.json();

  if (tokens.error) {
    console.error("❌ 錯誤:", tokens.error_description || tokens.error);
    res.writeHead(500);
    res.end("Error: " + JSON.stringify(tokens));
  } else {
    console.log("\n✅ 成功取得 tokens!\n");
    console.log("請把以下內容加到 .env.local：\n");
    console.log(`GA4_CLIENT_ID=${CLIENT_ID}`);
    console.log(`GA4_CLIENT_SECRET=${CLIENT_SECRET}`);
    console.log(`GA4_REFRESH_TOKEN=${tokens.refresh_token}`);
    console.log(`\n（access_token 會自動用 refresh_token 更新，不需要存）\n`);

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      "<h2>✅ 授權成功！</h2><p>請回到終端機查看 refresh token，然後加到 .env.local</p><p>可以關閉此視窗。</p>"
    );
  }

  server.close();
});

server.listen(3939, () => {
  console.log("等待授權回調 (http://localhost:3939/callback)...\n");
  // Try to open browser, fall back to printing URL
  import("open")
    .then((mod) => mod.default(authUrl))
    .catch(() => {
      console.log("請手動開啟以下網址：\n");
      console.log(authUrl);
      console.log();
    });
});
