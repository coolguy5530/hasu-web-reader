FROM node:22-slim
WORKDIR /app
COPY shared/cloudflare.mjs shared/cloudflare.mjs
COPY cf-watch/watch.mjs cf-watch/watch.mjs
CMD ["node", "cf-watch/watch.mjs"]
