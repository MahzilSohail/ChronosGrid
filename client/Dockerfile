FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY client/package.json ./client/
RUN npm ci --workspace=client --include-workspace-root
COPY client ./client
RUN npm run build --workspace=client

FROM nginx:1.27-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/client/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
