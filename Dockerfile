# ZPS SaleKit – ảnh chạy production (server Fastify + giao diện web đã build).
# Node 26: chạy thẳng file .ts (type stripping), không cần bước biên dịch server. Dữ liệu ở PostgreSQL (DATABASE_URL);
# /data chỉ còn giữ file SQLite của bản cũ để chuyển dữ liệu (node server/src/cli/migrateSqlite.ts /data/salekit.db).

FROM node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN npm install -g pnpm@11.0.0 && npm cache clean --force
WORKDIR /app

# ---- Build giao diện web
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY web web
# web dùng chung bảng biểu tượng Zalo và thẻ phân loại hội thoại của server
COPY server/src/zalo/emoticons.ts server/src/zalo/emoticons.ts
COPY server/src/convLabels.ts server/src/convLabels.ts
COPY server/src/zalo/reactions.ts server/src/zalo/reactions.ts
COPY server/src/orders/shared.ts server/src/orders/shared.ts
COPY server/src/orders/payment.ts server/src/orders/payment.ts
RUN pnpm --filter web build

# ---- Ảnh chạy: chỉ thư viện production của server + web/dist
FROM base AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 DATA_DIR=/data
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile --prod --filter server && rm -rf /pnpm/store
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.ts"]
