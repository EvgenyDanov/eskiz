# Развёртывание ЭСКИЗ

Используйте одну из схем. Все они запускают код вашего репозитория ЭСКИЗ.

| Способ | Для чего подходит |
|---|---|
| [Docker](#docker) | Собственный компьютер, NAS или VPS с Docker; простой запуск |
| [Fly.io](#flyio) | Облачный сервер с постоянным томом |
| [Render](#render) | Развёртывание через веб-интерфейс с постоянным диском |
| [Свой VPS](../INSTALL.md) | Полный контроль через nginx, systemd и резервные копии |

## Постоянное хранилище обязательно

SQLite хранит базу в файлах. По умолчанию облачные сервисы могут удалять файлы контейнера при перезапуске или новом развёртывании. Храните базы и загруженные клиентские макеты в одном постоянном томе. Том сам по себе не является резервной копией: держите проверенные архивы вне сервера.

<a id="docker"></a>
## Docker

```bash
git clone https://github.com/EvgenyDanov/eskiz.git
cd eskiz
cp .env.example .env
chmod 600 .env
```

Сгенерируйте секрет и запишите его в .env как `PSC_SECRET` (не публикуйте его):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Задайте `PSC_AUTH=1`, `PSC_PUBLIC_URL` и `PSC_SOURCE_URL` на точную реально развёрнутую версию исходников. Затем:

```bash
docker compose up -d --build
```

Откройте http://localhost:3333. Для доступа из интернета необходимы HTTPS, правильно настроенный обратный прокси и закрытый прямой доступ к порту контейнера. Используйте [руководство установки](../INSTALL.md#production-install).

При необходимости можно собрать образ без Compose:

```bash
docker build -t eskiz:local .
docker run -d --name eskiz \
  -p 127.0.0.1:3333:3333 \
  -e PSC_SECRET=your-generated-secret \
  -e PSC_AUTH=1 \
  -e PSC_SOURCE_URL=https://github.com/EvgenyDanov/eskiz \
  -v eskiz-data:/data \
  eskiz:local
```

Последняя команда использует локально собранный образ, а не несуществующий публичный образ. Храните постоянный секрет отдельно, не передавайте реальное значение в общедоступном журнале или командной истории. В контейнере новая база — `/data/eskiz.db`, а клиентские файлы — `/data/uploads`, доступные по символической ссылке `public/uploads`.

### Уже есть установка

Не запускайте новый Compose до проверки фактического тома и резервной копии. Новый том по умолчанию называется `<project>_eskiz-data`; смена его имени не переносит существующие данные. Если ранее использовали другой том, укажите его точное имя в `ESKIZ_DATA_VOLUME` в .env и при необходимости `PSC_CONTAINER_DB=/data/printshop.db`. При наличии старой БД механизм выбора пути открывает существующий файл вместо создания пустого, а при двусмысленности требует явного выбора. Сохраняйте прежний `PSC_SECRET`.

Проверьте фактический том через:

```bash
docker volume ls
docker inspect "$(docker compose ps -q app)" --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}'
```

Не используйте `docker compose down -v` для остановки существующей установки: этот флаг удаляет тома и данные.

### Обслуживание

```bash
docker compose logs -f
git pull && docker compose up -d --build
docker compose down
```

Сначала делайте проверенную резервную копию. Последняя команда останавливает контейнеры, но не удаляет постоянный том.

<a id="backups"></a>
### Резервное копирование

Создайте проверенный согласованный снимок всех БД, включая управляющую базу и организации. SQLite-снимок безопаснее прямого копирования работающих файлов.

```bash
VOLUME=$(docker inspect "$(docker compose ps -q app)" --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}')
test -n "$VOLUME" && docker volume inspect "$VOLUME" >/dev/null || exit 1
docker compose exec -T app node --no-warnings bin/snapshot.mjs /data /data/_snapshot
docker run --rm --network none -v "$VOLUME:/data:ro" alpine \
  sh -c 'tar czf - -C /data/_snapshot . -C /data uploads' > "eskiz-$(date +%F).tar.gz"
```

В архиве находятся снимки БД в корне и каталог uploads. Убедитесь, что все команды выполнились успешно, архив читается и содержит ожидаемые файлы. Сохраните его вне сервера. Для Linux без Docker используется [deploy/backup.sh](backup.sh).

### Восстановление

Восстановление изменяет базы и макеты. Сначала сделайте свежую резервную копию текущей установки. Проверяйте восстановление в отдельно созданной установке, а не на рабочей. Выберите доверенный архив, распакуйте в новый пустой каталог, проверьте его структуру и убедитесь, что целевой том выбран правильно. Остановите приложение.

```bash
mkdir restore-eskiz
tar -xzf eskiz-YYYY-MM-DD.tar.gz -C restore-eskiz
docker compose stop app
docker compose run --rm --no-deps -v "$PWD/restore-eskiz:/restore:ro" app \
  node --env-file-if-exists=.env bin/restore.mjs /restore --data-root /data
```

Эта команда показывает план без изменений. Если план, путь и состав резервной копии верны, выполните:

```bash
docker compose run --rm --no-deps -v "$PWD/restore-eskiz:/restore:ro" app \
  node --env-file-if-exists=.env bin/restore.mjs /restore --data-root /data --yes
docker compose start app
curl -fsS 'http://127.0.0.1:3333/health?strict=1'
```

Скрипт проверяет резервные файлы, сохраняет заменяемые данные, отводит старые журналы SQLite WAL/SHM и восстанавливает макеты. Не заменяйте файлы БД обычным `cp` поверх работающего приложения. Обычный /health — проверка живого процесса; strict=1 дополнительно проверяет доступность организаций.

Если архив создан прежним вариантом со вложенным каталогом `_snapshot`, перенесите распакованные снимки в отдельный подготовленный каталог и положите туда же папку uploads из того же архива, затем укажите этот каталог. Старые имена файлов БД поддерживаются механизмом восстановления; не переименовывайте файлы вручную вместе с журналами.

<a id="flyio"></a>
## Fly.io

```bash
cp deploy/fly.toml fly.toml
# Выберите собственное свободное имя app и регион в fly.toml.
fly launch --no-deploy --copy-config
fly volumes create eskiz_data --size 3
fly secrets set PSC_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
fly deploy
fly secrets set PSC_PUBLIC_URL=https://your-app.fly.dev
```

Проверьте постоянный том eskiz_data с mount /data и установите PSC_SOURCE_URL. Не используйте предполагаемый домен: укажите выданный платформой адрес. Оставьте минимум один работающий экземпляр, иначе автоматизации не будут выполняться при остановленном сервере. Тарифы, наличие домена и условия TLS зависят от провайдера.

<a id="render"></a>
## Render

1. Скопируйте `deploy/render.yaml` в `render.yaml`, зафиксируйте файл и отправьте в свой репозиторий.
2. В панели Render выберите **New → Blueprint** и свой репозиторий.
3. Проверьте конфигурацию постоянного диска `eskiz-data` с mount /data и выполните развёртывание.
4. После запуска задайте PSC_PUBLIC_URL и PSC_SOURCE_URL; секрет генерируется платформой.

Шаблон предполагает постоянный диск и один экземпляр: SQLite рассчитана на одного писателя. Не запускайте конфигурацию без постоянного хранилища и не обещайте доступность на конкретном тарифе, не проверив текущие условия Render.

<a id="which-should-you-pick"></a>
## Что выбрать

Для своего сервера я рекомендую Docker или обычный VPS по инструкции [INSTALL.md](../INSTALL.md). Отдельные коммерческие интеграции, платёжные системы и провайдеры не требуются для основной CRM. Проверяйте резервные копии и фактическую доступность каждого подключения до реального использования.
