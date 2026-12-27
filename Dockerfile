FROM node:26-bookworm-slim
WORKDIR /app
RUN npm install -g pnpm@12.30.1
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV HOST=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["pnpm","start"]
