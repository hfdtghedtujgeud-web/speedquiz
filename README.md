# SpeedQuiz — 个人题目速刷全栈 Web 应用（V1.1）

严格按照策划部《V1 策划指令》构建的个人题目速刷全栈 Web 应用：**免填 AI Key 即可启动**、**自动随机生成安全密钥**、**网页内 3 步可视化引导连接 Google Drive**、**公网网页直通订阅 OAuth 登录**。

## 1. 一键部署到 Google Cloud Run（方案 A 最短路径）

1. 将本仓库推至你的 GitHub，或在 [Google Cloud Shell](https://shell.cloud.google.com/) 中克隆本仓库：
   ```bash
   git clone <你的仓库地址> && cd speedquiz
   bash scripts/deploy-cloudrun.sh
   ```
2. 脚本会自动随机生成加密密钥并部署上线，结束后直接输出 `https://speedquiz-xxxx.run.app` 专属网址。
3. 浏览器打开该网址，按首页 **「3 步开箱引导」** 点击直达按钮启用 Google Drive API、复制自动识别的回调地址创建 OAuth 凭证、填入个人 Gmail 保存，即可直接 Google 登录使用！

## 2. 订阅账号公网网页 OAuth 兼容说明（实测基于 `@earendil-works/pi-ai` 源码）

| 订阅提供商 | 公网 HTTPS 网页端可用性 | 授权方式 |
| :--- | :--- | :--- |
| **OpenAI Codex (ChatGPT Plus/Pro)** | ✅ **100% 原生直通（首选推荐）** | RFC 8628 设备码（`auth.openai.com/codex/device`），无需 `localhost` 回调 |
| **GitHub Copilot** | ✅ **100% 原生直通（首选推荐）** | GitHub 设备码（`github.com/login/device`），无需 `localhost` 回调 |
| **Anthropic (Claude Pro/Max)** | ✅ **100% 原生直通** | 官方 Copy Code 模式（复制 `platform.claude.com` 授权码粘贴即可） |
| **Kimi For Coding** | ✅ **100% 原生直通** | RFC 8628 设备码，无需 `localhost` 回调 |
| **OpenAI (Sign in with ChatGPT) / OpenRouter** | ✅ **网页可用（手动粘贴回调 URL）** | 授权后浏览器跳转 `127.0.0.1`（无法打开属正常），复制地址栏完整 URL 粘贴回弹窗即可 |
| **Google AI Ultra** | ⚠️ **受 Google 官方 OAuth 审批限制** | Google 对 `generative-language.peruserquota` 仅放行单独审批的 `Desktop app` Client，未审批个人 Client 会被 Google 拦截；建议优先使用 **OpenAI Codex / GitHub Copilot 订阅**，或去 [Google AI Studio](https://aistudio.google.com/apikey) 免费申请 1 个 `GEMINI_API_KEY` 粘贴即用 |

## 3. 本地启动体验

```bash
npm install
npm run build
DEV_LOCAL_MODE=true npm start
# 浏览器打开 http://localhost:8080
```
