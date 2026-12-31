# Built by deploy.sh from a staging folder holding gp/ (with engine.mjs bundled and data/ copied) and shared/ (../shared)
FROM node:22-slim
WORKDIR /app/gp
ENV NODE_ENV=production
COPY shared /app/shared
COPY gp/server.mjs gp/store.mjs gp/engine.mjs ./
COPY gp/data ./data
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
