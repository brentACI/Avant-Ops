# Production image for Cloud Run. Built from the Next.js standalone output.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm run build:jobs

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Scheduled jobs (Cloud Run job avant-ops-jobs runs: node jobs.cjs <job>)
COPY --from=build /app/dist/jobs.cjs ./jobs.cjs
USER node
EXPOSE 8080
CMD ["node", "server.js"]
