# CloudBase 个人版适配与验证

同一份 Java 服务支持三种运行方式。选择由服务端环境变量 `YOYI_STATE_BACKEND` 决定。应用不会执行建表、迁移、切换小程序路由或删除旧数据的操作。

| 取值 | 业务库和运行状态 | 准备条件 |
| --- | --- | --- |
| 不设置或 `redis` | MySQL 8 + Redis，保留原有 Redis 客户端、锁和缓存 | 沿用现有配置。V005 无需升级 |
| `postgresql` | PostgreSQL 同时承担业务库、会话和并发控制 | 在独立新库初始化 P001，无需 Redis |
| `mysql` | MySQL 8 同时承担业务库、会话和并发控制 | 在单独的 MySQL 环境完成 V006 并授权，无需 Redis |

未知模式会阻止启动。Redis 不可用时不会自动改用 SQL。同一业务库的所有写入实例须使用同一模式，防止不同锁和幂等记录互相不可见。

## 先确认目标环境

[腾讯云的新建环境说明](https://cloud.tencent.com/document/product/876/121103)列出了 PostgreSQL 模式。[数据库连接说明](https://docs.cloudbase.net/database/postgresql/connecting-to-postgresql)介绍了后端可使用的 PostgreSQL 协议。购买或切换前仍需在目标账号确认以下条件。

- 云托管允许部署仓库根目录的 Dockerfile，容器能通过 JDBC 访问目标库，能连接微信接口及私有对象存储。按实例数核算连接数、内存和冷启动时间。套餐额度与实际费用需另行确认。
- 可使用独立数据库账号、私有 schema、事务、行锁、触发器和按表授权。优先使用数据库直连或保留会话的连接方式。应用依赖每条连接的时区、事务隔离级别和搜索路径。
- 目标环境可以关联本小程序的 AppID，服务能接受小程序的云托管调用。检查[小程序接入说明](https://docs.cloudbase.net/run/develop/access/mini)。切换前保持 `frontend/miniprogram/config/environment.js` 中的开发版和体验版指向原服务。

## 隔离验证

在仓库根目录依次运行。准备 JDK 17 或兼容版本、Maven、Python 3、Redis 服务端与 CLI。PostgreSQL 测试另需 Python 的 `psycopg[binary]` 3.x。两个 SQL 脚本共用构建目录，请串行运行。首次下载 Maven 依赖时可加 `--online`，默认离线。

```sh
python3 scripts/test-personal.py --postgres-bin /path/to/postgresql-16/bin
python3 scripts/test-personal.py --mysql-bin /path/to/mysql-8.0/bin --check-redis
python3 scripts/test-isolated.py --package
node --test frontend/miniprogram/tests/*.test.cjs
```

前两条命令只接受数据库程序目录，在本机回环地址启动临时数据库。脚本使用随机凭据、临时目录和合成数据，先测试打包后的服务能以受限账号启动、登录、退出，再用测试账号准备业务数据并执行并发、预约、签到、历史课、余额和流水等回归。加上 `--check-redis` 会在升级临时 MySQL 库之前额外启动 V005 和临时 Redis，验证不设置模式开关时的兼容性。隔离测试关闭真实微信登录并使用临时文件存储。

## 在全新的 PostgreSQL 库中初始化

以下为后续部署步骤。请先核对目标主机、库名和当前账号。不要在原 MySQL 库上执行，也不要将 MySQL 的迁移脚本交给 PostgreSQL。

1. 使用数据库管理入口为新库准备普通登录角色 `pilates_runtime`，仅允许连接目标库，避免继承管理权限。由独立的建库账号在新库完整执行 [P001](../database/postgresql/P001__personal.sql)。脚本以事务新建私有 `pilates` schema，包含业务结构、基础角色和配置、锁记录、授权及版本记录。已有同名 schema 会中止初始化。不要向小程序客户端角色开放该 schema。
2. 使用[个人版配置清单](../deploy/wechat-cloudrun/runtime-personal.env.example)，填写实际 JDBC 地址、受限账号及受保护密码。示例地址为 `jdbc:postgresql://HOST:PORT/DB?currentSchema=pilates&sslmode=verify-full`。按目标实例要求安装可信 CA 并校验证书主机名。保留镜像的 JVM 上海时区。不要沿用 MySQL 专用预检模式或旧环境的私网例外。
3. 仅在空白门店、没有导入员工账号时，使用下面的离线工具初始化首个管理员。将 Java properties 配置文件置于仓库外，权限设为 0600。填写 `url`、`database`、`user`、`password`、`bootstrap.username` 和 `bootstrap.name`。使用包含 `currentSchema=pilates` 的单主机 URL。管理员登录密码由终端提示输入。工具会核对主机、数据库、当前 schema、P001 状态及员工表是否为空。

```sh
java -Dloader.main=com.yoyi.pilates.infra.tools.DatabaseTool \
  -cp backend/target/pilates-server.jar org.springframework.boot.loader.launch.PropertiesLauncher \
  --mode bootstrap-postgresql --config /private/path/bootstrap.properties \
  --expect-postgres-host HOST
```

4. 通过云托管受保护配置填入独立随机 `JWT_SECRET`（至少 48 个字符）、无末尾斜杠的 HTTPS 服务地址、微信及私有 COS 凭据。应用启动会校验账号、表和版本、预约规则、时区和任务锁。验证内部健康检查、微信登录、图片读写及真机预约和签到后，再决定是否切换流量。

## MySQL 环境的兼容方式

保留 Redis 时继续使用[原配置清单](../deploy/wechat-cloudrun/runtime.env.example)。如在独立 MySQL 8 环境试用无 Redis 方式，请先备份并按[升级手册](PRODUCTION-UPGRADE-RUNBOOK.md)核对目标实例。当前 MySQL 离线迁移工具会按序执行到 [V006](../database/production/V006__mysql_runtime.sql)。V006 新增两张表，不导入原 Redis 数据。运行账号需对 `runtime_state` 有 SELECT、INSERT、UPDATE、DELETE 权限，对 `runtime_mutex` 有 SELECT、INSERT、UPDATE 权限。显式设置 `YOYI_STATE_BACKEND=mysql`，沿用 MySQL 连接和存储配置。旧版程序可能拒绝 V006，保留原环境进行回退。

## 切换前核对

- **数据**。P001 只初始化空库。历史会员、余额、课程、预约和图片不会自动迁过去。迁移另行安排停写窗口和可恢复的完整备份，先在副本上转换并验证主键、关联、生成列、基础配置冲突、时间与金额精度、序列下一值。逐会员核对余额与流水，抽查预约、签到和历史课。图片需同时核对私有 COS 对象与 `file_object` 记录。
- **运行状态**。SQL 模式使用数据库时间判断会话、二维码、限流与幂等记录是否过期，按事务持有业务锁。切换前排空在途请求和待投递任务，切换后重新登录并刷新签到码。微信接口令牌在无 Redis 模式下只缓存于当前进程。若启用手机号能力，先用单实例验证令牌和接口配额。
- **缩容与回退**。缩容至零期间进程内定时任务暂停，恢复后会补扫部分过期任务，提醒可能延迟。连接池需同时容纳任务锁和业务连接。先保留原实例、备份和配置，禁止新旧两端同时写入。新库已有写入时，回退前须先停写并核对、回补新增数据。
