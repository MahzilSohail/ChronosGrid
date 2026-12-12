FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY worker/package.json worker/tsconfig.json ./worker/
RUN npm ci --workspace=worker --include-workspace-root
COPY worker/src ./worker/src
RUN npm run build --workspace=worker

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY worker/package.json ./worker/
RUN npm ci --workspace=worker --omit=dev
COPY --from=builder /app/worker/dist ./worker/dist
EXPOSE 9102
CMD ["node", "worker/dist/index.js"]
