FROM node:24-bookworm-slim AS build
WORKDIR /opt/boxline
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.mjs ./
COPY scripts ./scripts
COPY src ./src
COPY server ./server
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 BOXLINE_DATA_DIR=/var/lib/boxline
WORKDIR /opt/boxline
RUN install -d -o node -g node -m 0700 /var/lib/boxline
COPY --from=build /opt/boxline/dist ./dist
COPY server ./server
COPY src ./src
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node","-e","fetch('http://127.0.0.1:4173/api/team/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/index.mjs"]
