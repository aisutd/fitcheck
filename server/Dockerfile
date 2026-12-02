# Shopping search (SerpApi). Needs SERPAPI_KEY at run time.
# Built from the repository root because it shares the app's shopping rules in src/:
#   docker build -f server/Dockerfile -t fitcheck-shopping .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8789
COPY server/shopping.cjs server/
COPY src/ src/
USER node
EXPOSE 8789
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:8789/health || exit 1
CMD ["node", "server/shopping.cjs"]