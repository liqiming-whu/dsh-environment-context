# DSH 环境上下文

[English](README_EN.md)

为 DeepSeek Harness 提供时间、天气、地点、电量和设备信息。打开会话即可采集，不必常开设置页。模型看到的是该会话的一份运行时上下文快照，而不是不断改写的系统提示。

## 兼容性

**0.8.2** 要求 DSH `>=0.4.0-rc.2`，使用 DSH 0.4.0-rc.2 SDK、Cordis 4.3 和宿主提供的 React 19。

DSH 0.3 用户请保留 [v0.8.1](https://github.com/liqiming-whu/dsh-environment-context/releases/tag/v0.8.1)。仍在使用 DSH 0.2.2-rc.5 的用户请保留 [v0.7.1](https://github.com/liqiming-whu/dsh-environment-context/releases/tag/v0.7.1)。

升级沿用原有设置。用户设置是插件 `Config` 的 volatile 字段，保存后无需重启插件或新建会话。显示开关在下次组装时生效；改变采集条件后，新数据须等待该会话首份匹配报告。

## 安装

复制 [dsh-environment-context-0.8.2.tgz](https://github.com/liqiming-whu/dsh-environment-context/releases/download/v0.8.2/dsh-environment-context-0.8.2.tgz) 的链接，粘贴到 DSH「插件 → 添加插件」。也可下载后在安装包所在目录执行：

```powershell
dsh plugin --profile desktop add ./dsh-environment-context-0.8.2.tgz
```

通过命令行更新 `desktop` 前请完全退出桌面应用；若使用 `dsh web`，请将 profile 改为 `web`。同步更新 Host 和客户端后重新打开现有页面，再到 **设置 → 环境上下文** 检查。

> [!NOTE]
环境文本追加在模型输入尾部，不把逐秒变化的时间写入系统提示前缀。这样可避免本插件使此前缀失效，但不保证特定模型或请求的缓存命中率。

## 功能

- 自动读取浏览器首选语言：语言字符串以 `zh` 开头（例如 `zh-CN`、`zh-TW`、`zh_CN`）时使用中文，其余语言使用英文；配置 `locale` 仅作为浏览器语言不可用时的回退。
- 设置页标题、字段、选项、提示和状态文案与上述语言规则同步切换。
- 时间、时区、星期分别开关。
- 天气源：Open-Meteo、MET Norway、wttr.in；自动模式严格按 Open-Meteo → MET Norway → wttr.in 顺序容错，手动选择某个提供方时只请求该提供方。
- 天气状况、风向和地点请求与注入语言一致。
- 地点：手动城市或浏览器 Geolocation 自动定位；不使用代理地址或公网 IP。
- 反向地址解析：Nominatim、BigDataCloud、Photon；自动模式固定按 Nominatim → BigDataCloud → Photon 容错。
- 地址缓存键包含反向解析供应商，天气缓存键包含天气供应商和坐标，避免跨源混用。
- 刷新失败时，天气和地点只可回退到同键旧缓存，并标注状态；Host 仍检查字段本身是否过期。电量采集失败不沿用旧值。
- 地点、天气状况、温度、体感、湿度、风速可分别开关。
- 电量、充电状态、系统设备名称、型号、平台及自定义设备名称。
- 设置页提供预览、诊断和手动强制刷新；正常采集不依赖设置页。
- 自动定位时才显示反向地址解析设置；手动模式只显示城市输入。

## 哪个会话的数据会被使用？

- **采集端**是正在显示会话的网页。会话可见、配置就绪且插件开启时，客户端在首次显示、恢复可见或获得焦点时尝试采集，并约每分钟尝试刷新；并发请求去重，天气和地点仍按各自缓存周期取数。隐藏或关闭网页后不会改由 Host 轮询。新建空白会话的会话栏可能尚未挂载，因此首条请求不保证有天气或电量。自动定位未经授权时不会通过定时采集弹出请求，可在设置页手动测试并授权。
- **归属**由 `sessionId` 和采集设置指纹 `collectionKey` 共同决定。浏览器每次读取传感器前，先向 Host 申请一次性 `captureId`。两台设备打开同一会话时，以 Host 签发顺序确定采集先后，已接受的报告不会被晚到的较早采集覆盖。插件无法判断哪台设备正在发消息。不同会话不互相借用地点、电量或浏览器时区。
- **升级时请同时更新 Host 和浏览器插件并刷新旧页面**。每次会话采集增加一次往返。清除报告会作废当前会话待提交的编号，更改采集设置或重启 Host 会作废全部编号。字段时间按浏览器采集时读数已有的年龄换算到 Host 签发时刻，网络延迟可能让读数提前过期。
- **无会话时**不选择任何浏览器报告。未带 `sessionId` 的 `GET /api/environment-context/snapshot` 不返回其他会话的报告；无法关联会话的模型请求只用 Host 时钟及配置回退，浏览器读数缺失时显示不可用或省略。独立设置页的手动测试只能本地预览，不会写入任意会话。
- **过期按字段算**，不是看最后一次 POST：电量有效期为 3 分钟；天气和地点分别使用 `weatherRefreshMinutes`（默认 30 分钟）和 `locationRefreshMinutes`（默认 10 分钟）。达到期限时不再把旧读数当现值；客户端重发旧读数不能给它续期。采样时的当前时间由 Host 时钟提供，按报告中的有效浏览器时区显示；缺失时使用 Host 本地时区。手动查询异地天气不会切换当前时间或星期。

## 注入方式

插件使用 DSH 官方 `systemPrompt.context()` 注册单一有序运行时上下文（`name: environment-context`，默认 `order: 20`）。Host 仍在每次提示组装时调用 provider，但插件按 `scope + signal` 缓存完整文本：每个宿主执行轮首次组装采样时间和环境，同轮工具步骤及请求准入刷新复用原文，下一轮重新采样。完整贡献仍交由 Host 作为带来源的 user 角色快照追加到模型输入尾部（DSH 侧对应 `source.form = "snapshot"`）；它不会修改系统提示文本，也不调用 `agent.inject()`。

这里的“轮”是宿主执行轮：新轮重采样，同轮内合入的 steering 不单独刷新。显示设置或禁用在下次组装时生效。若更改了采集设置（如手动城市、供应商、刷新间隔），先弃用旧报告；该会话首份匹配新 `collectionKey` 的报告可在同轮下一次组装补齐数据。之后的定时 POST 不打断同轮缓存，普通上报或清空的效果在下一轮采样时体现。HTTP 报告预览不受轮缓存约束；无 `scope` 或 `signal` 时实时组装，但不会绕过会话隔离。

这样做保持本插件同轮文本稳定，并不取消 Host 的逐请求快照，也不冻结权限、工作目录等其他上下文；后续请求仍返回完整贡献，不能用空字符串“跳过注入”，否则会从完整快照中撤回信息。

该上下文以 `interpolate: false` 注册：快照文本（地点名、天气描述、自定义设备名）不会被当作 `{{变量}}` 解析，避免外部数据被误读为提示变量。

DSH 要求模型可见输入可从请求记录重建，因此这些快照同样属于请求审计数据；插件不会绕过该约束。

### 双语注入示例

浏览器首选语言以 `zh` 开头（例如 `zh-CN`、`zh-TW` 或 `zh_CN`）时：

```text
【现实环境信息】
当前时间：2026年8月19日 17:36:49
时区：Asia/Shanghai
星期：星期三
地点：<当前地点>
天气：小毛毛雨
温度：34.4°C（体感：38.7°C）
湿度：52%
风速：8.2 km/h 东北
电量：100%
充电状态：充电中
设备信息：
设备名称：<设备名称>
设备型号：<设备型号>
平台：Microsoft Windows 11
```

浏览器首选语言不是中文（例如 `en-US`、`ja-JP` 或 `fr-FR`）时统一注入英文：

```text
[Current environment]
Local time: Aug 19, 2026, 5:36:49 PM
Time zone: Asia/Shanghai
Weekday: Wednesday
Location: <Current location>
Weather: Light drizzle
Temperature: 34.4°C (feels like 38.7°C)
Humidity: 52%
Wind: 8.2 km/h NE
Battery: 100%
Charging: yes
Device:
Name: <Device name>
Model: <Device model>
Platform: Microsoft Windows 11
```

注入语言优先采用该会话匹配报告中的浏览器首选语言；没有可用报告或语言信息时才用配置回退。地点、天气状况和风向按语言分别请求、缓存。

## 系统与浏览器接口

- 自动位置：浏览器 Geolocation API，不读取代理地址或公网 IP。
- 电量：浏览器 Battery Status API；失败时明确显示不可用，不复用旧值。
- 设备：DSH Host 使用 Node `os` 与 Windows CIM `Win32_ComputerSystem`、`Win32_OperatingSystem`，不使用 User-Agent。
- 设备采集通过 DSH `ctx.subprocess` 执行；PowerShell 显式使用 UTF-8、清除代理环境变量，并设置输出上限和超时。

## 隐私

手动城市名发送给 Open-Meteo Geocoding；天气查询会将对应坐标发给选定的天气服务，自动定位还会将坐标发给反向地址解析服务。自动选择供应商时按上述顺序尝试，成功即停止。电量来自上报浏览器；系统设备名、型号和平台来自 DSH Host，不一定是浏览器所在设备。Host 的报告缓存在内存中，重启即失效；已经进入模型请求的字段仍属于该请求的审计记录。会话归属用于防止串用，不是设备身份认证或访问控制。

## 开发与验证

使用 Node.js `^24.22.3 || >=26.13.1` 和 pnpm 11（项目指定 11.19.0）。

```powershell
pnpm install --frozen-lockfile
pnpm run check
pnpm pack
```

验证覆盖 Host 的设置表单与真实 Loader 条目、`systemPrompt` 组装、浏览器模块加载，以及天气和反向地址解析回退。回归测试还覆盖同一会话内快慢 30 秒的设备、乱序上传、清除、Host 重启、字段过期和同轮缓存。

## 许可证

[MIT](LICENSE)

## 友情链接
[Linux.Do](https://linux.do/) — 新的理想型社区
