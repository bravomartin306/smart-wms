FROM node:22-bookworm-slim

WORKDIR /app

# Install build tools only if native fallback is needed for better-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Ensure persistent directories exist
RUN mkdir -p /app/server/data /app/server/backups /app/server/uploads

ENV NODE_ENV=production
ENV PORT=3001

EXPOSE 3001

CMD ["node", "server/index.js"]
