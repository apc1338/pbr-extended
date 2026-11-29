#!/bin/sh
set -e

REPO_RAW="https://raw.githubusercontent.com/apc1338/pbr-groups-plugin/main/files"

if [ "$(id -u)" -ne 0 ]; then
    echo "Error: run as root" >&2
    exit 1
fi

command -v ucode >/dev/null 2>&1 || { echo "Error: ucode not found (OpenWrt 22.03+ required)" >&2; exit 1; }
command -v wget >/dev/null 2>&1 || { echo "Error: wget not found" >&2; exit 1; }

echo "[1/5] Creating directories..."
mkdir -p /etc/pbr \
         /usr/libexec/rpcd \
         /www/luci-static/resources/view/pbr-groups \
         /usr/share/luci/menu.d \
         /usr/share/rpcd/acl.d

echo "[2/5] Downloading plugin files..."
wget -q -O /usr/libexec/rpcd/pbr-groups "$REPO_RAW/usr/libexec/rpcd/pbr-groups"
chmod +x /usr/libexec/rpcd/pbr-groups

wget -q -O /www/luci-static/resources/view/pbr-groups/main.js "$REPO_RAW/www/luci-static/resources/view/pbr-groups/main.js"
cp /www/luci-static/resources/view/pbr-groups/main.js /www/luci-static/resources/view/pbr-groups/index.js
wget -q -O /www/pbr-groups.html "$REPO_RAW/www/pbr-groups.html"
wget -q -O /usr/share/luci/menu.d/luci-app-pbr-groups.json "$REPO_RAW/usr/share/luci/menu.d/luci-app-pbr-groups.json"
wget -q -O /usr/share/rpcd/acl.d/luci-app-pbr-groups.json "$REPO_RAW/usr/share/rpcd/acl.d/luci-app-pbr-groups.json"

if [ ! -f /etc/pbr/groups.json ]; then
    echo "[3/5] Creating empty /etc/pbr/groups.json..."
    echo '{"groups":[]}' > /etc/pbr/groups.json
else
    echo "[3/5] Keeping existing /etc/pbr/groups.json."
fi

echo "[4/5] Configuring dnsmasq and pbr..."
touch /etc/pbr/awg0_domains.dnsmasq

if ! uci -q get dhcp.@dnsmasq[0].addnmount | grep -q '/etc/pbr'; then
    uci add_list dhcp.@dnsmasq[0].addnmount='/etc/pbr'
    uci commit dhcp
fi

if ! grep -q '^conf-file=/etc/pbr/awg0_domains.dnsmasq' /etc/dnsmasq.conf 2>/dev/null; then
    echo 'conf-file=/etc/pbr/awg0_domains.dnsmasq' >> /etc/dnsmasq.conf
fi

if [ -f /etc/config/pbr ]; then
    if ! uci -q get pbr.config.supported_interface | grep -qw 'awg0'; then
        uci add_list pbr.config.supported_interface='awg0'
        uci commit pbr
    fi
fi

echo "[5/5] Configuring uhttpd (:8088), clearing LuCI cache and restarting services..."
if ! uci -q get uhttpd.pbrgroups >/dev/null 2>&1; then
    uci set uhttpd.pbrgroups=uhttpd
    uci add_list uhttpd.pbrgroups.listen_http='0.0.0.0:8088'
    uci add_list uhttpd.pbrgroups.listen_http='[::]:8088'
    uci set uhttpd.pbrgroups.home='/www'
    uci set uhttpd.pbrgroups.index_page='pbr-groups.html'
    uci set uhttpd.pbrgroups.ubus_prefix='/ubus'
    uci set uhttpd.pbrgroups.no_dirlists='1'
    uci set uhttpd.pbrgroups.rfc1918_filter='1'
    uci set uhttpd.pbrgroups.max_requests='12'
    uci set uhttpd.pbrgroups.max_connections='100'
    uci commit uhttpd
fi
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd restart
/etc/init.d/uhttpd restart
sleep 1

if [ -f /etc/config/pbr ]; then
    ubus call pbr-groups apply >/dev/null 2>&1 || true
fi

echo "Done! Open LuCI -> Services -> PBR Groups or http://<router-ip>:8088/ (press Ctrl+F5 to refresh)."
