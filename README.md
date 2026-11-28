# PBR Groups (LuCI plugin)

LuCI-плагин для OpenWrt (22.03–25.12+, `firewall4` / `nftables`) для управления группами доменов и IPv4-подсетей поверх `pbr` (`dnsmasq-full` + `nftset`) и интерфейса `awg0` (AmneziaWG).

## Быстрая установка на OpenWrt (одной командой)

```sh
wget -qO- https://raw.githubusercontent.com/apc1338/pbr-groups-plugin/main/install.sh | sh
```

При первом запуске создаётся пустой `/etc/pbr/groups.json` (дальше группы добавляются или импортируются через веб-интерфейс). При повторном запуске скрипт обновляет только файлы плагина, не трогая твои списки.

## Структура `files/`
- `files/www/luci-static/resources/view/pbr-groups/main.js` — интерфейс в LuCI (**Services → PBR Groups**)
- `files/usr/libexec/rpcd/pbr-groups` — `rpcd`-бэкенд на `ucode` (чтение/сохранение `groups.json`, генерация `/etc/pbr/awg0_domains.dnsmasq`, обновление `pbr` и перезапуск `pbr` + `dnsmasq`)
- `files/usr/share/luci/menu.d/luci-app-pbr-groups.json` — пункт меню в LuCI
- `files/usr/share/rpcd/acl.d/luci-app-pbr-groups.json` — права доступа `ubus`

## Как залить локальные изменения на роутер с Windows
Запусти в PowerShell из этой папки:
```powershell
.\deploy.ps1
```
*(По умолчанию скрипт подключается к `root@192.168.0.1`; можно переопределить через `-RouterIP`.)*
