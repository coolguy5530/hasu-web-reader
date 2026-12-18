# Built by deploy.sh from a staging folder holding admin/ and shared/ (../shared, also used by services/beta/)
FROM node:22-slim
WORKDIR /app/admin
ENV NODE_ENV=production
COPY shared /app/shared
COPY admin/server.mjs ./
COPY admin/public ./public
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
