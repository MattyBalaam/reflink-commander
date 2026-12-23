# ---- build ----
# Output is plain JS, so build on the native platform and only switch arch for runtime.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
# Debian base: GNU coreutils cp supports --reflink=always (BusyBox/Alpine cp does not).
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    BASE_DIR=/volume1 \
    DATA_DIR=/data
COPY --from=build /app/build ./build
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
RUN mkdir -p /data && chmod 777 /data
EXPOSE 3000
CMD ["node", "build"]
