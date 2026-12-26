FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_API_BASE=/api
ARG VITE_WARRANTY_BASE_URL=http://localhost:5174/warranty
ARG VITE_ATTENDANCE_TIMEZONE=Asia/Tehran
ENV VITE_API_BASE=${VITE_API_BASE} \
    VITE_WARRANTY_BASE_URL=${VITE_WARRANTY_BASE_URL} \
    VITE_ATTENDANCE_TIMEZONE=${VITE_ATTENDANCE_TIMEZONE}
RUN npm run build

FROM nginx:stable-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
