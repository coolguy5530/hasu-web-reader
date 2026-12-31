# Built by deploy.sh from a staging folder holding beta/ and shared/ (../shared, also used by services/admin/)
FROM node:22-slim
WORKDIR /app/beta
ENV NODE_ENV=production
COPY shared /app/shared
# every module of the server (a list of names left one out once, 2026-12-31); edge/ is the Worker's, not copied
COPY beta/*.mjs ./
COPY beta/public ./public
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
