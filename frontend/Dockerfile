FROM node:22.22.2-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27.4-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY netmap-site.conf /etc/nginx/netmap-site.conf
COPY netmap-auth-proxy.conf /etc/nginx/netmap-auth-proxy.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
