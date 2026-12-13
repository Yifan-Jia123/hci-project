# Windows Server 公网部署运维

当前服务器：`121.43.190.83`，项目目录：`C:\hci-project`。

前端静态文件由 Nginx 提供，`/api/` 反向代理至本机 FastAPI。
应用和数据库均由 Windows 服务管理，与 SSH、远程桌面会话无关。

| 服务 | 用途 | 监听 |
| --- | --- | --- |
| `HciWeb` | Nginx 前端与 API 代理 | `0.0.0.0:80` |
| `HciBackend` | FastAPI，单 worker | `127.0.0.1:8000` |
| `HciMySQL` | MySQL 8.0 | `127.0.0.1:3306` |

三个服务均配置为自动启动及故障重启。服务依赖顺序为 MySQL → 后端 → Web。
已测试后端进程异常退出后的自动恢复；尚未通过实际重启服务器验证开机启动。

## 文件位置

- 前端：`C:\hci-project\frontend\dist`
- 后端：`C:\hci-project\backend`
- 后端虚拟环境：`C:\hci-project\backend\.venv`
- 后端配置：`C:\hci-project\backend\.env`
- Nginx 配置：`C:\hci-project\runtime\nginx-1.28.0\conf\nginx.conf`
- 服务配置：`C:\hci-project\services\HciBackend.xml`、`HciWeb.xml`
- MySQL 配置：`C:\hci-project\mysql.ini`
- MySQL 数据：`C:\hci-project\mysql-data`
- 应用日志：`C:\hci-project\logs`
- Nginx 日志：`C:\hci-project\runtime\nginx-1.28.0\logs`
- 数据库管理员凭据：`C:\hci-project\database\credentials.json`，仅供服务器管理员使用。

## 检查与重启

在服务器管理员 PowerShell 中执行：

```powershell
Get-Service HciMySQL,HciBackend,HciWeb
Invoke-RestMethod http://127.0.0.1:8000/
(Invoke-RestMethod http://127.0.0.1/api/v1/graph?limit_nodes=10).success
Get-Content C:\hci-project\logs\HciBackend.err.log -Tail 50
```

更新后端或 `.env` 后，按依赖顺序重启：

```powershell
Stop-Service HciWeb
Restart-Service HciBackend
Start-Service HciWeb
```

需要重启数据库时：

```powershell
Stop-Service HciWeb
Stop-Service HciBackend
Restart-Service HciMySQL
Start-Service HciBackend
Start-Service HciWeb
```

## 更新前端

在开发机 `frontend` 内执行 `npm ci`、`npm run build`，然后将整个 `dist`
上传替换服务器的 `C:\hci-project\frontend\dist`。服务器无需安装 Node.js。
更新前先保存旧版 `dist`，以便回滚。

## 公网入口

Windows 防火墙已添加 HTTP 80 入站规则。阿里云安全组还需放行入方向 TCP 80。
网页入口为 `http://121.43.190.83/`，不是远程桌面的 3389 端口。
无需将 MySQL 3306 或后端 8000 开放到公网。

目前未配置域名和 HTTPS。域名解析后再配置 TLS 证书和 443 入口。

## 数据范围

2026-11-30 从本机现有数据库迁移，双方计数一致：996 个酶、685 个化合物、
628 个反应、1799 条酶反应边。BLAST 主体共 1025 条（包含变体序列）。
这是本机当前数据库的规模，并非 README 中历史全量数据规模。

数据库助手未配置外部模型密钥，使用项目原有无密钥模式。
