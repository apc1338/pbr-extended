param(
    [string]$RouterIP = "192.168.0.1",
    [string]$User = "root",
    [switch]$WithGroups
)

$base = Join-Path $PSScriptRoot "files"

Write-Host "Uploading plugin files to $User@$RouterIP..."
scp -O "$base\usr\libexec\rpcd\pbr-groups" "${User}@${RouterIP}:/usr/libexec/rpcd/pbr-groups"
scp -O "$base\www\luci-static\resources\view\pbr-groups\main.js" "${User}@${RouterIP}:/www/luci-static/resources/view/pbr-groups/main.js"
scp -O "$base\usr\share\luci\menu.d\luci-app-pbr-groups.json" "${User}@${RouterIP}:/usr/share/luci/menu.d/luci-app-pbr-groups.json"
scp -O "$base\usr\share\rpcd\acl.d\luci-app-pbr-groups.json" "${User}@${RouterIP}:/usr/share/rpcd/acl.d/luci-app-pbr-groups.json"

if ($WithGroups) {
    Write-Host "Uploading groups.json..."
    scp -O "$base\etc\pbr\groups.json" "${User}@${RouterIP}:/etc/pbr/groups.json"
}

Write-Host "Clearing LuCI cache and restarting rpcd..."
ssh "${User}@${RouterIP}" "chmod +x /usr/libexec/rpcd/pbr-groups && rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache && /etc/init.d/rpcd restart"
Write-Host "Done! Refresh LuCI with Ctrl+F5."
