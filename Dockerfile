FROM node:22-bookworm-slim

WORKDIR /app

COPY Ofc-mom/package*.json ./
RUN npm ci --omit=dev

COPY Ofc-mom/ ./

ENV NODE_ENV=production

CMD ["npm", "start"]
