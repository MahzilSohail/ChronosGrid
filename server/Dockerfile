FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY server/package.json server/tsconfig.json ./server/
RUN npm ci --workspace=server --include-workspace-root
COPY server/src ./server/src
RUN npm run build --workspace=server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY server/package.json ./server/
RUN npm ci --workspace=server --omit=dev
COPY --from=builder /app/server/dist ./server/dist
COPY server/src/data/schema.sql ./server/dist/data/schema.sql
EXPOSE 4000 9101
CMD ["node", "server/dist/index.js"]
