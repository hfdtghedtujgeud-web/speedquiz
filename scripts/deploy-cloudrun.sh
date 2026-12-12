#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# SpeedQuiz — 方案 A 一键上线脚本（Google Cloud Run，全自动生成密钥，免填 AI Key）
# ==============================================================================
# 用法：
#   1. 在 Google Cloud Shell（或本机已登录 gcloud 的终端）运行：
#        bash scripts/deploy-cloudrun.sh
#   2. 约 2-3 分钟后输出一个 HTTPS 网址，直接浏览器打开按 3 步引导登录即可！
# ==============================================================================

SERVICE_NAME="${SERVICE_NAME:-speedquiz}"
REGION="${REGION:-asia-northeast1}"

echo "🚀 正在准备部署 SpeedQuiz 到 Google Cloud Run（区域: ${REGION}）..."

if ! command -v gcloud >/dev/null 2>&1; then
  echo "❌ 未检测到 gcloud CLI。建议直接打开 https://shell.cloud.google.com/（Google Cloud Shell，自带 gcloud）执行本脚本。"
  exit 1
fi

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
if [ -z "${PROJECT_ID}" ] || [ "${PROJECT_ID}" = "(unset)" ]; then
  echo "❌ 请先选择 Google Cloud 项目：gcloud config set project <你的项目ID>"
  exit 1
fi

echo "📦 当前项目：${PROJECT_ID}"
echo "🔧 正在确保 Cloud Run / Cloud Build / Artifact Registry / Google Drive API 已开启..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  drive.googleapis.com \
  --project="${PROJECT_ID}" >/dev/null

# 自动随机生成强加密密钥（如服务已存在则保留旧密钥，避免旧会话失效）
EXISTING_SESSION_SECRET="$(gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format="value(spec.template.spec.containers[0].env[?name=='SESSION_SECRET'].value)" 2>/dev/null || true)"
EXISTING_ENC_KEY="$(gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format="value(spec.template.spec.containers[0].env[?name=='CREDENTIALS_ENCRYPTION_KEY'].value)" 2>/dev/null || true)"

SESSION_SECRET="${EXISTING_SESSION_SECRET:-$(openssl rand -hex 32)}"
CREDENTIALS_ENCRYPTION_KEY="${EXISTING_ENC_KEY:-$(openssl rand -hex 32)}"

echo "🔐 已自动就绪安全会话密钥与凭证加密密钥（无需手动填写）。"
echo "☁️  开始构建镜像并上线至 Cloud Run（无需任何 AI API Key）..."

ENV_VARS="NODE_ENV=production,DEV_LOCAL_MODE=false,SESSION_SECRET=${SESSION_SECRET},CREDENTIALS_ENCRYPTION_KEY=${CREDENTIALS_ENCRYPTION_KEY}"

# 如用户环境变量里预先提供了 Google OAuth 配置，则顺带持久化注入 Cloud Run
if [ -n "${GOOGLE_OAUTH_CLIENT_ID:-}" ] && [ -n "${GOOGLE_OAUTH_CLIENT_SECRET:-}" ] && [ -n "${ALLOWED_USER_EMAILS:-}" ]; then
  ENV_VARS="${ENV_VARS},GOOGLE_OAUTH_CLIENT_ID=${GOOGLE_OAUTH_CLIENT_ID},GOOGLE_OAUTH_CLIENT_SECRET=${GOOGLE_OAUTH_CLIENT_SECRET},ALLOWED_USER_EMAILS=${ALLOWED_USER_EMAILS}"
fi

gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --platform=managed \
  --allow-unauthenticated \
  --memory=512Mi \
  --cpu=1 \
  --min-instances=0 \
  --max-instances=2 \
  --set-env-vars="${ENV_VARS}"

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format='value(status.url)')"

echo ""
echo "=============================================================================="
echo "✅ SpeedQuiz 已成功上线！"
echo "🌐 你的专属 HTTPS 网址：${SERVICE_URL}"
echo ""
echo "👉 接下来只需 2 步（全图形界面，零命令行）："
echo "   1. 直接在浏览器打开：${SERVICE_URL}"
echo "   2. 按首页「3 步开箱引导」点直达按钮创建 Google OAuth 凭证、复制回调地址并粘贴保存，即可登录使用！"
echo "   3. 登录后点击顶部「AI 大脑切换」，直接用你的 ChatGPT Plus/Pro（OpenAI Codex）或 GitHub Copilot 订阅登录即可拆卷！"
echo "=============================================================================="
