# Self-hosted MapsHQ API container (#199)
FROM oven/bun:1.3.10-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY . .
ENV NODE_ENV=production
ENV MAPSHQ_OFFLINE_MODE=true
EXPOSE 3000
CMD ["bun", "run", "./buddy", "serve"]
