# 我的家 · 国网只读通道（实验版）

iPad 1.10.0 的“用电 → 新房 · 国网同步”默认关闭。只安装 iPad 网页并不能获取网上国网数据。不要在网页输入网上国网密码、短信验证码、户号、GitHub 令牌或 HA 管理令牌。

## 数据来源

- 已有 Home Assistant 和 [hass-state-grid](https://github.com/stevenjoezhang/hass-state-grid) 的家庭可以试用下面的只读组件。按上游 0.11.0 的实体结构开发。没有在真实 HA、国网河南或 iPad 上联调。
- 没有 HA 时，standalone.py 提供异步 collect 和 poll 函数。需要由你自己控制的已授权客户端提供 async_query_history，并提供接收快照的 publish 协程。默认每 12 小时一次，任何异常均停止，保留上次成功的快照。它不会登录、模拟新设备或部署云服务。只有手机和 iPad 并且没有上述来源时，自动取数暂不可用。

## 在自己的 HA 中配置

1. 在 HA 中确认新房的“上一日用电量”实体包含 daily_history，核对实际地址和用电日期。不要仅凭户号尾数选择。要使用独立 HTTPS 地址，证书需受 iPad 信任。建议只通过家庭网络或可信私人网络访问，不要把 HA 管理端口直接暴露到公网。
2. 将本目录 custom_components/homepad_grid 文件夹复制到 HA 的 /config/custom_components/ 下。用自己的密码管理器生成 64 个随机十六进制字符，作为专用只读密钥，存入 HA 的 secrets.yaml，键名为 homepad_grid_read。不要将密钥发到聊天中或提交到仓库。
3. 将下方配置加入 configuration.yaml，把实体名称改成自己核对过的实体。检查配置并重启 HA。

```yaml
homepad_grid:
  daily_sensor: sensor.state_grid_1234_latest_daily_usage
  read_key: !secret homepad_grid_read
```

4. 在 iPad 的“连接数据源”填写服务根地址（仅 https://域名 和可选端口）及只读密钥。确认最近一天度数与网上国网一致后保存。服务端仅接受 https://chin-zero.github.io 页面发送的专用密钥。使用其他站点前需修改 ORIGIN。反向代理要允许 OPTIONS 和 X-Homepad-Key，避免记录此头部。如果 HA 全局跨域设置与本组件冲突，请停用组件，不要放开所有来源。
5. 网页打开或回到前台时会读取数据，成功后至少间隔一小时，刷新按钮可立即重读。HA 刷新频率由上游集成决定。“最近读取”不是电表抄表时间。低余额提示仅在页面内显示，预付费阈值 20 元。图中 — 表示未返回。已结算月账单独立显示，不用单价补算。
6. 读密钥和同步账本存放在此网页来源的 IndexedDB，没有另外加密，同源网页脚本可能读取。请仅在个人设备上使用。断开会清除本机同步记录，请同时在服务端更换密钥并重启以撤销访问。更换绑定账户时需要重新确认。手动账本不受影响。

## 接口和离线检查

GET /api/homepad_grid/v1 使用 X-Homepad-Key 请求头，禁止缓存、禁止重定向。返回 JSON 格式见 standalone.py 的 project。该接口不允许控制家庭设备。桥接服务不需要国网账号。上游集成自身会存储登录信息，使用前请检查其隐私说明。

在本目录运行 python3 test_reader.py | node test_feed.cjs。使用模拟的 HA 注册表和两个虚构户号，不访问网络。