FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
USER node
# preview 會載入 vite.config.ts，沿用同一套唯讀限制與 token 附加
CMD ["node_modules/.bin/vite", "preview", "--configLoader", "native", "--host", "0.0.0.0", "--port", "5173", "--strictPort"]
