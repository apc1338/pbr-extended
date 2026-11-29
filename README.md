# PBR Extended (OpenWrt / LuCI plugin)

Плагин и отдельный веб-интерфейс (`:8088`) для OpenWrt (22.03–25.12+, `firewall4` / `nftables`) для управления группами доменов и IPv4-подсетей поверх `pbr` (`dnsmasq-full` + `nftset`), живого мониторинга DNS и управления прокси (**AmneziaWG** и **sing-box**).

## Быстрая установка на OpenWrt (одной командой)

```sh
wget -qO- https://raw.githubusercontent.com/apc1338/pbr-extended/main/install.sh | sh
```

После установки доступны:
- Отдельный веб-интерфейс: `http://<IP-роутера>:8088/`
- Страница в LuCI: **Services → PBR Extended**

При первом запуске создаётся пустой `/etc/pbr/groups.json` (дальше группы добавляются или импортируются через веб-интерфейс). При повторном запуске скрипт обновляет только файлы плагина, не трогая твои списки.

## Структура `files/`
- `files/www/pbr-groups.html` – отдельный адаптивный веб-интерфейс на порту `8088` (группы правил, мониторинг DNS, управление AmneziaWG и sing-box)
- `files/www/luci-static/resources/view/pbr-groups/main.js` – интерфейс в LuCI (**Services → PBR Extended**) с кнопкой перехода на `:8088`
- `files/usr/libexec/rpcd/pbr-groups` – `rpcd`-бэкенд на `ucode`
- `files/usr/share/luci/menu.d/luci-app-pbr-groups.json` – пункт меню в LuCI
- `files/usr/share/rpcd/acl.d/luci-app-pbr-groups.json` – права доступа `ubus`

## Как залить локальные изменения на роутер с Windows
Запусти в PowerShell из этой папки:
```powershell
.\deploy.ps1
```
*(По умолчанию скрипт подключается к `root@192.168.0.1`; можно переопределить через `-RouterIP`.)*
