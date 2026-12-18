FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY server.mjs loadReport.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
