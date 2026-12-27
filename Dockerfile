# Multi-stage production container for single-origin Krikbuzz Live
# Serves compiled React SPA (frontend/dist), Express REST (/api/*), and native WebSocket (/ws)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm ci --include=dev

COPY shared ./shared
COPY backend ./backend
COPY frontend ./frontend

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

# Non-root runtime user
RUN addgroup -S krikbuzz && adduser -S krikbuzz -G krikbuzz

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder --chown=krikbuzz:krikbuzz /app/shared/dist ./shared/dist
COPY --from=builder --chown=krikbuzz:krikbuzz /app/backend/dist ./backend/dist
COPY --from=builder --chown=krikbuzz:krikbuzz /app/frontend/dist ./frontend/dist

USER krikbuzz
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "backend/dist/server.js"]
