# EdgeShort 架构治理

基线 `2679052`。仓库根目录直接发布，保留已有的 EdgeOne Blob SDK。无构建步骤，无新增依赖。下列图谱按运行时的调用方向阅读。

## 入口与所有权

| 入口 | 调用方向和状态 |
| --- | --- |
| 访客 | middleware 区分平台与品牌域名，内部路由解析成员或品牌绑定，跳转读取根路径类型和链接缓存，GET 等待访问分片写入。错误页由 `_error-page.js` 输出。 |
| 管理台 | `admin/app.js` 编排登录与看板视图，`list.js` 管理筛选、游标和请求序号，`dialogs.js`、`agent.js` 管理弹窗，`api.js` 统一请求与会话失效。依赖单向，版本由 `admin/index.html` 的 import map 统一。会话接口可带首屏数据。公开链接和授权范围由服务端返回。 |
| 管理与集成 | 会话和 v1 Key 分别鉴权，链接与分组共用处理器。MCP 每次 POST 验证身份并复用这些处理器。设备配对只在兑换时生成 Key。独立下载的连接器不依赖仓库模块。 |
| Cloud | 首次设置、登录与成员管理使用 Node。Edge 读取安装配置、校验签名和实时权限。管理员登录名与存储 owner `admin` 分离。 |
| 测试 | `preview.mjs` 发现真实路由，回环 HTTP 使用内存或本地磁盘。HA 演练用两个进程共享原子文件夹具。均不访问生产。 |

| Blob 范围 | 权威状态与写入约束 |
| --- | --- |
| system、setup | installation 只创建一次，bootstrap 与设置码标记供首次安装。 |
| users、account-locks、ratelimit | 成员 revision 控制授权编辑，version 控制会话失效。登录失败计数独立，读取故障时放行限流检查。 |
| links、group-names、route-locks | 根记录决定短链或分组，目录仅作索引。成员路径用 `~` 编码。跨根写入按序获取锁。 |
| visits、visit-shards | 存量内嵌值、旧计数与按稳定 ID 的写入者分片累加。重试覆盖同一快照。单条读取与列表降级策略不同。 |
| domains | registry 决定品牌绑定，write-lock 串行化变更。域名激活检查已有目标。 |
| api-keys、api-key-usage、device-pairs | 撤销保留原记录，使用时间独立限频。窗口内票据、决定与兑换依靠条件创建。 |

## 决策与进度

1. 存储。统一条件创建与锁释放，只把 SDK 条件冲突映射成占用。路径锁仍用 ISO 时间，账号和域名锁仍用毫秒。存储层封装分页前缀、根筛选、并发上限及目录键。旧数据无需迁移。
2. 运行时。Cloud 独占口令派生、登录限流和成员写入。Edge 共享签名 Cookie 格式和实时身份查询。静态检查覆盖模块循环、反向依赖及 SDK 入口，独立实现验证口令摘要互操作。
3. Key。手动与配对共用生成、查找、脱敏和 owner 规则。设备兑换冲突一律失败，手动写入保留同一记录的重试识别。MCP 与配对共用来源和 JSON 媒体类型检查，各自保留协议错误格式。
4. 短链。`_link-model.js` 统一短码、分组、路径和有效期。`_publication.js` 统一记录到公开响应的转换。访客与列表读取域名注册表时不加载域名管理处理器。列表和详情复用计数合并，保留各自的故障策略。
5. 管理台。公开、无依赖的 `link-query.js` 供静态 ES 模块与 Edge 共用。关键词跨 URL 和备注时，原就地编辑会错误隐藏匹配行。统一搜索、文件名顺序和首屏条数，保留无需重新拉取整页的更新方式。
6. 跨入口契约。静态表单、OpenAPI 与运行时对照字段和范围，指南与路由对照操作集合，MCP 对照列表参数。首页是共享颜色的基准，错误页保持内联以支持品牌域名。管理台保留独立的浅色对比度。CI 同时检查错误响应、全站安全头及管理页缓存。
7. Makers 路由发现。构建器按文本匹配 `onRequest`，可能把工具函数识别为入口。JSON 媒体类型检查改名为 `hasJsonContentType`。架构测试扫描 Edge、Cloud 和共用查询模块，要求匹配到的标识符是当前模块导出的方法处理器或通用处理器。
8. 跳转与计数。根路径读取跨过编辑时，重新读取映射，避免回填旧缓存。分片两次写入均未获确认时，后续批次另用新分片，保留可能已持久化的快照。改名与升级分组复制源路径的旧计数及原时间，忽略目标路径残留值。
9. 账号与请求。登录、会话和 Key 均要求成员身份与所读记录一致、授权组列表有效。REST 与 MCP 以字节校验请求体。配对只将应用定义的请求错误返回客户端，存储异常返回 503。错误日志保留操作与合法 HTTP 状态，去掉异常原文。
10. 后台表单。账号授权选项合并账号已有授权，勾选不变时只提交账号状态。分组有效期只有在输入后才更新。弹窗关闭清除明文，迟到的签发响应不能填入新弹窗。搜索等待输入法组词结束。清除废弃的短码样式。
11. 中断恢复。改名和升级共用暂存逻辑，只允许同一链接身份恢复已占用的目标。重试以当前源记录为准，刷新 home 缓存。历史默认成员沿用首次编辑时的路径身份，短码被新 ID 复用后不会继续指向它。
12. 发布边界。Makers 会复制工程文件。中间件对测试和治理文件、根目录说明、包清单、配置及中间件源码返回不缓存的 404，不占用 docs 和 test 短码或分组。保护依赖中间件执行，原始静态产物中仍有这些文件。

## 验证记录

命令在远端工作区执行，调度器同步并安装锁定的依赖。

- 基线 · t3-gcp-tw-8c · 47/47 · `t3-remote-test --medium "hostname && npm ci --ignore-scripts && node --test test/{accounts,installation,groups,domains,edgeshort,mcp,agent-guide}.test.js"`
- 存储 · t3-gcp-tw-8c · 28/28 · `t3-remote-test --medium "hostname && node --test test/{blob,accounts,groups,domains,installation,link-page,pairing,reliability}.test.js"`
- auth · YD-1380 · 39/39 · `t3-remote-test --medium "hostname && node --test test/{architecture,installation,accounts,edgeshort,mcp,connector-startup}.test.js"`
- keys · YD-1380 · 36/36 · `t3-remote-test --medium "hostname && node --test test/{api-keys,pairing,mcp,accounts,edgeshort,connector-startup}.test.js"`
- links · FnOS-DX5189 · 48/48 · `t3-remote-test --medium "hostname && node --test test/{publication,link-page,management-flow,accounts,domains,groups,edgeshort,mcp,reliability,agent-guide}.test.js"`
- ui-before · YD-1380 · Chromium 复现筛选后编辑丢行 · `t3-remote-test --medium --browser "hostname && npm install --prefix .governance-logs --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright-core@1.56.1 && node .governance-logs/ui.mjs before"`
- ui · FnOS-DX5189 · Chromium 修复后 1440、1280、1024、768、390 五档登录报错、数据、无匹配、保存禁用、加载均无页面横向溢出。保存保留到期时间、顺序和匹配行。专项 5/5 · `t3-remote-test --medium --browser "hostname && npm install --prefix .governance-logs --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright-core@1.56.1 && node .governance-logs/ui.mjs after && node --test test/{architecture,link-page,management-flow}.test.js"`
- contracts · Ubuntu-YD7989 · 5/5 · `t3-remote-test --light "hostname && node --test test/{contracts,agent-guide}.test.js"`
- 收尾 · YD-1380 · 68/68，HA 通过 · `t3-remote-test --heavy "hostname && npm test && npm run test:ha"`。强制重启后保留 10 次访问，双进程并发 20 次再由存活进程处理 1 次，恢复 11 个逐项校验的对象。旧会话、口令、Key、授权及跳转均通过。
- 终审修复 · YD-1380 · 改名前 `t3-remote-test --light "hostname && node --test --test-name-pattern=Makers test/architecture.test.js"` 命中 `_lib.js` 的误匹配。改名后 `t3-remote-test --light "hostname && npm test"` 通过 69/69。
- Makers 构建对照 · YD-1380 · `t3-remote-test --medium "hostname && bash .makers-r1/build.sh"`。临时脚本在三个独立副本执行 `edgeone makers build`（CLI 1.7.15），比较输出的 `edge-functions/config.json` 路由表达式集合和 `index.js` 中的 `pagesFunctionResponse = onRequest;` 次数。主线 `2679052` 为 22 条、0 次，修复前 `bc2d10a` 为 24 条、6 次，修复后为 22 条、0 次，与主线集合一致。误生成的 `^/_lib$` 和 `^/_pairing$` 已消失。

### 第二轮

- Ubuntu-YD7989 · 修复前复现 3 项故障 · `t3-remote-test --light "hostname && node --test test/reliability.test.js"`
- t3-gcp-tw-8c · 跳转及计数 37/37 · `t3-remote-test --medium "hostname && node --test test/{reliability,edgeshort,groups,publication}.test.js"`
- YD-1380 · 修复前 4 项失败 · `t3-remote-test --light "hostname && node --test test/request-boundaries.test.js"`
- Ubuntu-YD7989 · 请求与身份 40/40 · `t3-remote-test --medium "hostname && node --test test/{request-boundaries,accounts,api-keys,installation,mcp,pairing,edgeshort}.test.js"`
- t3-gcp-tw-8c · Chromium 修复前 6 个断言失败 · `t3-remote-test --medium --browser "hostname && npm install --prefix .r2-check --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright-core@1.56.1 && node .r2-check/admin.mjs before"`
- t3-gcp-tw-8c · Chromium 修复后 9 项交互通过，五档宽度覆盖错误、数据、空搜索、加载、保存禁用 · `t3-remote-test --medium --browser "hostname && npm install --prefix .r2-check --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright-core@1.56.1 && node .r2-check/admin.mjs after"`
- Ubuntu-YD7989 · 中断升级与历史默认成员修复前 2 项失败 · `t3-remote-test --light "hostname && node --test --test-name-pattern='root upgrade|legacy default' test/reliability.test.js"`
- t3-gcp-tw-8c · 恢复与分组 39/39 · `t3-remote-test --medium "hostname && node --test test/{reliability,groups,management-flow,edgeshort}.test.js"`

两轮浏览器脚本、Playwright 和构建对比脚本为远程临时夹具。首轮搜索常驻回归用例见 `test/link-page.test.js`，使用相同的跨字段关键词 `fixture demo`。

第二轮构建在 `origin/main`（2679052）和待提交代码的独立副本中运行 CLI 1.7.15 的 `edgeone makers build`。两份产物的 22 条路由和方法集合一致，均无多余通用分支。中间件按默认规则覆盖全部路径，管理台、查询模块、说明和连接器共 7 份公开资源与源文件逐字节一致。HA 强制重启保留 10 次访问，双进程并发和故障后续写共 21 次，恢复 11 个已校验对象。

## 后续与边界

- 保留 MCP 的 HTTP 适配，以便复用 REST 授权、锁和缓存失效。保留单段和多段路由文件以匹配 Makers 的文件路由入口。
- 缓存失效仍按节点尽力执行，访问计数写入失败仍返回 degraded 并记录警告。HA 覆盖进程和对象恢复，未模拟跨区域故障。
- 本分支未部署。发布前在独立 Makers 预览核对根目录共享模块加载、品牌域名改写及节点缓存。未执行线上操作。

## Pending User Decisions

本轮无需迁移或上线。保留历史会话、旧 Key 扫描、存量计数和 pending 域名处理。移除这些读取路径需要存量证据。

涉及并发策略的两处现有限制仍需在改变写入协议前定案，以下为代码审查结论，未在生产验证。

- 登录失败计数是按 IP 的读改写，并发失败可能少计。严格跨实例计数需要原子票据或串行化，并明确存储不可用时是否继续允许登录。
- 域名激活检查和短链修改分别持有域名锁与路径锁，二者不构成事务。若要求同时写入也严格互斥，需要决定能否接受额外协调写入及冲突重试。未改动锁格式、强制接管或分片压缩策略。
