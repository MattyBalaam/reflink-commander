# ---- build ----
# Output is plain JS, so build on the native platform and only switch arch for runtime.
FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Node 26 has no corepack: install the pnpm version pinned in package.json's packageManager.
RUN npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

# ---- runtime ----
# Debian base: GNU coreutils cp supports --reflink=always (BusyBox/Alpine cp does not).
FROM node:26-slim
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
