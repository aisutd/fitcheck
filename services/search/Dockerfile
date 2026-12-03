# AI outfit ideas (Groq). Needs GROQ_API_KEY at run time.
#   docker build -t fitcheck-search services/search
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production SEARCH_HOST=0.0.0.0 SEARCH_PORT=5001
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.cjs ./
USER node
EXPOSE 5001
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:5001/health || exit 1
CMD ["node", "server.cjs"]