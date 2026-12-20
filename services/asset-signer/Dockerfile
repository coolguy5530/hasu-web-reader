# Built by deploy.sh from a staging folder holding asset-signer/ and shared/ (../shared: the fixes store and the GCS
# helper, also used by services/admin/ and services/beta/)
FROM node:22-slim
WORKDIR /app/asset-signer
ENV NODE_ENV=production
COPY shared /app/shared
COPY asset-signer/server.mjs asset-signer/loadReport.mjs asset-signer/karaokeFix.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
