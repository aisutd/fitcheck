# Fairness check (Gemini). Needs GEMINI_API_KEY at run time.
#   docker build -t fitcheck-analysis services/analysis
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src/ src/
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:8787/health || exit 1
CMD ["node", "src/index.js"]