# Serves the MCP server over Streamable HTTP on $PORT (default 8080).
# The image tag must match the "playwright" version in package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble

WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci --omit=dev
COPY src ./src

ENV NODE_ENV=production \
    PORT=8080 \
    FOUNDER_PROFILES_CACHE_DIR=/tmp/founder-profiles-mcp
EXPOSE 8080
USER pwuser
CMD ["node", "src/server.js", "--http", "--host", "0.0.0.0"]
