FROM node:24-alpine
RUN apk add --no-cache curl
WORKDIR /app
COPY package.json ./
COPY lib ./lib
COPY src ./src
COPY public ./public
COPY data ./data
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
CMD ["node", "src/server.mjs"]
