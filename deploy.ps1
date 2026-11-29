param(
    [string]$RouterIP = "192.168.0.1",
    [string]$User = "root",
    [switch]$WithGroups
)

$base = Join-Path $PSScriptRoot "files"

Write-Host "Uploading plugin files to $User@$RouterIP..."
scp -O "$base\usr\libexec\rpcd\pbr-groups" "${User}@${RouterIP}:/usr/libexec/rpcd/pbr-groups"
scp -O "$base\www\luci-static\resources\view\pbr-groups\main.js" "${User}@${RouterIP}:/www/luci-static/resources/view/pbr-groups/main.js"
scp -O "$base\www\luci-static\resources\view\pbr-groups\main.js" "${User}@${RouterIP}:/www/luci-static/resources/view/pbr-groups/index.js"
scp -O "$base\www\pbr-groups.html" "${User}@${RouterIP}:/www/pbr-groups.html"
scp -O "$base\usr\share\luci\menu.d\luci-app-pbr-groups.json" "${User}@${RouterIP}:/usr/share/luci/menu.d/luci-app-pbr-groups.json"
scp -O "$base\usr\share\rpcd\acl.d\luci-app-pbr-groups.json" "${User}@${RouterIP}:/usr/share/rpcd/acl.d/luci-app-pbr-groups.json"

if ($WithGroups) {
    Write-Host "Uploading groups.json..."
    scp -O "$base\etc\pbr\groups.json" "${User}@${RouterIP}:/etc/pbr/groups.json"
}

Write-Host "Configuring uhttpd on :8088, clearing LuCI cache and restarting services..."
$remoteCmd = @'
chmod +x /usr/libexec/rpcd/pbr-groups
if ! uci -q get uhttpd.pbrgroups >/dev/null; then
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
'@
ssh "${User}@${RouterIP}" $remoteCmd
Write-Host "Done! Open http://${RouterIP}:8088/ or refresh LuCI with Ctrl+F5."
