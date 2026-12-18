# dsh 0.3 认证兼容修复与安装

修复包版本：`@weibaohui/user-management@0.10.1-vvic.1`，为本地修复版本，未发布到 npm。

## 问题与修复

原 `0.10.0` 插件仅使用 `connection.authenticatedUrl()`，当前检查的 `dsh 0.3.0-rc.3` 已将入口 URL 的贡献移至同步 `webserver/entry-url` 事件。插件因此无法获取内部入口并建立回环 Cookie，用户通过网关后仍看到 Host 验证页，手动令牌认证又无法维持浏览器登录。

新增 `src/host-entry.js` 使用宿主公开入口事件，并保留旧版公开 builder。仅接受指向已配置上游、根路径、带单个非空 token 的 URL；不读取私有令牌或日志，不关闭 dsh 认证。内部 Cookie 仍由网关保管，不发给浏览器，所有外部请求仍经过用户管理门禁。网关仍是共享 dsh 实例，不提供用户数据隔离。

顺便修正默认监听地址在日志中显示为 `undefined` 的问题。未改变证书、账号、会话数据格式或前端代码。

## 验证

Linux Node 24.24.0 隔离目录执行语法检查及全部 112 项测试，全部通过。新增测试覆盖公开事件、旧入口兼容、非法或跨域入口拒绝，以及模拟认证上游的首页和 API Cookie 注入。Windows 测试有两项既有 POSIX 文件权限断言失败，因此以 Linux 结果为部署依据。

本次未替换在线插件、重启在线服务或调用模型。真实工作台页面与 WebSocket 仍需安装后验收。

## Windows 一键部署（建议）

从 PowerShell 执行，与 `Deploy-Knowledge.ps1` 一样沿用系统 SSH 认证，不在脚本内保存密码。默认目标为 `huzhengyao@192.168.6.99`，执行前应等待在线任务结束。

```powershell
# 仅检查本地修复包和脚本，不连接服务器。
& 'D:\coding-git\agent_harness\Deploy-UserManagement.ps1' -CheckOnly
# 上传修复包、停机备份、覆盖安装、核对版本并启动服务。
& 'D:\coding-git\agent_harness\Deploy-UserManagement.ps1'
```

入口脚本依赖同目录的 `deploy-user-management.sh`，两者应一起保留。备份包含整个 Web profile（含旧依赖）、用户账号与证书，可能占用较多空间；存放在服务器用户主目录并限制访问权限。停机后任何步骤失败都会请求停止服务，保留备份和安装包供恢复；不会自动回滚配置或数据。成功后也保留上传包，方便重装。

成功检查包括安装版本、服务存活和 HTTPS 登录页可达，不代替登录后工作台与 WebSocket 的人工验收。脚本不会创建用户、调用模型或修改 systemd 配置。

## 安装修复包（手工方式）

本地已生成 `weibaohui-user-management-0.10.1-vvic.1.tgz`。上传至 `/home/huzhengyao/`，以原用户 `huzhengyao` 执行。保持 dsh 仅监听 `127.0.0.1:3080`，对外通过 HTTPS 19843 网关。

```bash
# 创建仅自己可读的备份，保存账号、证书和 Web profile 配置。
umask 077
# 将现有插件数据及整个 Web profile 备份到带时间戳的压缩包。
tar -czf "$HOME/dsh-user-management-backup-$(date +%Y%m%d-%H%M%S).tar.gz" \
  -C "$HOME/.dsh" user-management profiles/web

# 用同名本地修复包替换 npm 发布包，无须先卸载。
dsh plugin --profile web add "$HOME/weibaohui-user-management-0.10.1-vvic.1.tgz" -w
# 查看 Web profile 中实际安装的插件版本。
dsh plugin --profile web list @weibaohui/user-management --depth=0

# 等待当前任务结束后重启服务，使新代码生效。
sudo systemctl restart dsh
# 检查服务状态。
sudo systemctl status dsh --no-pager
# 检查启动日志，插件版本应显示 0.10.1-vvic.1。
sudo journalctl -u dsh -n 40 --no-pager -o short-iso
```

浏览器打开 `https://192.168.6.99:19843/`，刷新后使用已有用户登录，再确认工作台、历史、设置与连接正常；预期无需再次粘贴 dsh Host token。若 profile 插件管理提示包来源或信任确认，应检查安装输出，不要忽略失败后直接重启。

## 若确需先卸载

通常不需要。以下命令只用于先移除旧依赖再安装本地包；两条完成后才重启服务。不要在卸载后将服务作为无门禁实例开放，也不要删除 `~/.dsh/user-management/`。

```bash
# 从 Web profile 移除旧插件依赖；保留独立用户数据目录。
dsh plugin --profile web remove @weibaohui/user-management -w
# 立即安装修复包，恢复相同插件身份。
dsh plugin --profile web add "$HOME/weibaohui-user-management-0.10.1-vvic.1.tgz" -w
```

以后在市场点击更新可能重新安装上游版本并覆盖此修复。待上游版本确认包含兼容修复后，再切回官方包；回退到 `0.10.0` 会重新出现本次问题。
