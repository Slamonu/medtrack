# Build from the repository root: docker build -f server/Dockerfile -t medtrack-server .
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY shared ./shared
COPY server ./server
RUN npm install --workspace server --include-workspace-root=false --omit=dev
ENV DATA_FILE=/data/store.json
VOLUME /data
EXPOSE 8787
CMD ["npm", "start", "--workspace", "server"]
