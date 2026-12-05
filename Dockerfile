# ============================================================
# ওয়ার্কারের Docker ইমেজ
# Railway (বা Docker চলে এমন যেকোনো সার্ভার) রিপোর রুটের এই ফাইল নিজে খুঁজে নিয়ে বিল্ড করে।
# শুধু ওয়ার্কার এতে আছে; ওয়েব অ্যাপ Vercel-এ চলে (Root Directory: web)।
# গোপন তথ্য (DATABASE_URL, GOOGLE_SERVER_KEY, ANTHROPIC_API_KEY) ইমেজে নয় —
# Railway-র Variables-এ দিন, চালুর সময় ওয়ার্কার সেখান থেকে পড়ে।
# ============================================================

# ---------- ধাপ ১: TypeScript থেকে JavaScript বিল্ড ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# আগে শুধু প্যাকেজ তালিকা — কোড বদলালেও এই স্তর ক্যাশে থাকে, বিল্ড দ্রুত হয়
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY worker/package.json worker/
COPY web/package.json web/
RUN npm ci --workspace worker --no-audit --no-fund

COPY shared/ shared/
COPY worker/ worker/
RUN npm run build --workspace worker

# ---------- ধাপ ২: চালানোর ছোট ইমেজ ----------
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# tini: Chromium-এর শেষ হওয়া প্রসেস পরিষ্কার করে আর বন্ধের সংকেত ওয়ার্কারে পৌঁছে দেয়
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY worker/package.json worker/
COPY web/package.json web/
RUN npm ci --workspace worker --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# JavaScript-নির্ভর সাইট পড়ার হেডলেস Chromium আর তার সিস্টেম লাইব্রেরি
# (package-lock-এর Playwright ভার্সনের সঙ্গে মিলিয়ে নামে, তাই ভার্সন অমিলের ভয় নেই)
RUN ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/worker/dist worker/dist

# root ছাড়া সাধারণ ব্যবহারকারী হিসেবে চালানো (নিরাপত্তা)
USER node
WORKDIR /app/worker

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/index.js"]
