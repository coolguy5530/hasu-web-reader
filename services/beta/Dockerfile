# Built by deploy.sh from a staging folder holding beta/ and shared/ (../shared, also used by services/admin/)
FROM node:22-slim
WORKDIR /app/beta
ENV NODE_ENV=production
COPY shared /app/shared
COPY beta/server.mjs ./
COPY beta/public ./public
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
