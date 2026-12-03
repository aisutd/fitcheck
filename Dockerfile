# syntax=docker/dockerfile:1
# FitCheck web app. Builds the Expo web export, then serves it with nginx, which also forwards
# /svc/<port>/... to the other containers (the same paths the public site uses).
#   docker build -t fitcheck-web .        (or: docker compose up --build)

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV CI=1 EXPO_NO_TELEMETRY=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Optional: a Supabase project's URL and *publishable* key turn on accounts. Both end up in the
# browser bundle, so never pass a secret key here. Leave them empty to keep everything on the device.
ARG SUPABASE_URL=""
ARG SUPABASE_PUBLISHABLE_KEY=""
ENV EXPO_PUBLIC_SERVICES=gateway \
    EXPO_PUBLIC_SUPABASE_URL=$SUPABASE_URL \
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$SUPABASE_PUBLISHABLE_KEY
RUN npx expo export --platform web --output-dir dist-web

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist-web /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1
