# ЭСКИЗ
#
#   docker build -t printshopcrm .
#   docker run -p 3333:3333 -e PSC_AUTH=1 -e PSC_SECRET=$(openssl rand -hex 32) \
#     -v printshopcrm-data:/data printshopcrm
#
# PSC_AUTH=1 включает вход. Без него любой, кто достигнет порта, получает всё приложение и API.
# PSC_SECRET подписывает ссылки на клиентские документы; без него используется значение
# из репозитория, позволяющее подделывать такие ссылки. При публикации порта оба параметра
# обязательны. См. SECURITY.md.
#
# Можно использовать docker compose up -d: он сам подключит тома и .env.
#
# Минимум Node 22: приложение использует встроенный модуль node:sqlite и не требует
# компиляции нативного драйвера или инструментов сборки.

FROM node:22-alpine

# tini завершает дочерние процессы и передаёт сигналы. docker stop корректно останавливает
# приложение, а не ждёт принудительного завершения через 10 секунд.
# wget используется в проверке работоспособности.
RUN apk add --no-cache tini wget

ENV NODE_ENV=production
WORKDIR /app

# Сначала зависимости: правки кода не инвалидируют слой npm.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Данные находятся в томе, а не в образе или каталоге приложения. Пересборка контейнера
# не должна удалять базы организации и клиентские макеты. И те, и другие размещены в /data;
# загрузки доступны через символическую ссылку, а не отдельный том.
#
# Fly и Render не учитывают VOLUME в Dockerfile и сохраняют только тома из собственной
# конфигурации; в обоих шаблонах подключён один диск /data. Отдельный VOLUME для загрузок
# ранее приводил к удалению всех версий макетов и логотипов при развёртывании. База сохранялась,
# имена файлов оставались в art_versions и settings, но изображения отсутствовали в макетах,
# клиентских ссылках согласования и PDF.
#
#   /data          базы SQLite (PSC_DB)
#   /data/uploads  клиентские макеты и логотипы; ссылка из /app/public/uploads
ENV PSC_DB=/data/printshop.db
VOLUME ["/data"]

# Пользователь node (uid 1000) есть в базовом образе. Не запускайте публичное приложение
# от root внутри контейнера.
RUN mkdir -p /data/uploads && rm -rf /app/public/uploads && ln -s /data/uploads /app/public/uploads \
    && chown -R node:node /data /app/public
USER node

EXPOSE 3333
ENV PORT=3333

# Приложение отвечает на /health, как только готово обслуживать запросы.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" > /dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--no-warnings", "server.mjs"]
