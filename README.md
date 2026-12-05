# dsh-douyin

当前版本 **2.0.1** · 完整更新记录见 [CHANGELOG.md](CHANGELOG.md)

DSH（DeepSeek Harness）的**抖音私信通道**插件：在本机可见的 Edge 窗口里，收发私信、看图、看表情。

不是抖音官方 SDK，也不走无头请求——所有动作都发生在一个**你能看见、能随时关掉**的浏览器窗口里。

```
DSH ──工具调用──> 插件 ──CDP 点击──> 可见 Edge 窗口 ──> 抖音
```

## 能做什么（v2.0）

| 工具 | 作用 |
|---|---|
| `douyin_status` | 自检：Edge、脚本、python、端口、登录态、收件箱 |
| `douyin_dm_send` | 给锁定对象发一条私信（用户明确要求时才发）|
| `douyin_dm_read` | 读最近私信 |
| `douyin_media_fetch` | 把对方发的图片 / 表情原图抓到本地 |
| `douyin_inbox_check` | 手动抓一次新私信 |
| `douyin_peer_list` / `douyin_peer_bind` / `douyin_peer_unbind` | 锁定/解除会话对象 |
| `douyin_cookie_refresh` | 把浏览器登录态同步成 cookie 文件（读信要用）|
| `douyin_window` | 起/关那个带调试端口的窗口（起窗后会自动预热消息面板）|
| `douyin_voice_note` | 一句话做成语音（TTS + 封面 + 合成 mp4 + 发送）|
| `douyin_send_file` | 发本地文件（视频/音频/图片）|
| `douyin_slideshow` | 视频 → 按时间读得懂的图版 |
| `douyin_comment` | 评论（首次需人工过安全验证）|
| `douyin_feed_scan` | 扫推荐流 |
| `douyin_at` / `douyin_publish_video` | @ 人 / 发作品（实验性）|

**收件箱**：插件定时抓新私信（间隔可调，默认 10 秒），有新消息就以「**显示名**在抖音说：…」的形式推进会话，让 agent 醒过来。显示名在设置页里填（默认「对方」）。

**明确不做**：刷视频、推荐、@ 人、群发、发布视频。v1 只保「对话」。

## 装之前要有的

- **Windows 10/11**
- **Microsoft Edge**（默认位置；找不到在设置页填路径）
- **Node.js ≥ 18**
- **Python 3.9+**（读私信要用；装 `tools/douyin/requirements.txt` 里的依赖）

## 安装

插件目录放到 DSH profile 的依赖里（`@local/dsh-douyin`，用 link 指过来），并在 profile 的 `package.json` 里加进 `dsh.profile.bundles`。

```powershell
# 例：link 到 profile
cd $env:USERPROFILE\.dsh\profiles\desktop
npm install .\dsh-douyin      # 或在 package.json 里写 "@local/dsh-douyin": "link:C:/path/to/dsh-douyin"
```

然后重启 DSH。**改插件代码后必须真重启**：重载插件只重新注册工具，不重载模块与 bundle patch。

## 统一入口（推荐）

所有脚本调用都走一个入口，参数只写一处（插件内部也是调它）：

```powershell
node tools\douyin\bin.mjs status              # 自检
node tools\douyin\bin.mjs read --limit 20     # 读私信（图片/表情/视频消息不会丢）
node tools\douyin\bin.mjs send "正文" --to 昵称 --why "原因"
node tools\douyin\bin.mjs media --kind emoji  # 取表情原图
node tools\douyin\bin.mjs voice "晚安" --cover 晚安 --sub 明天见 --rate -25%
node tools\douyin\bin.mjs slideshow <视频路径或链接>
```

可用 verb：`status / read / send / media / file / slideshow / voice / comment / feed / publish / at`。

## 首次配置

打开 **设置 → 抖音私信**：

1. 点「**起窗口**」→ 会在任务栏起一个独立的 Edge 窗口（独立 profile，和日常 Edge 互不影响）
2. 在窗口里**扫码登录抖音**
3. 点「**同步登录态**」→ 把 cookie 同步给插件（读信用）
4. **锁定会话对象**：填对方昵称（uid 可留空）→「校验并锁定」
5. 「读最近 10 条」/「测试发一条」验证

> ⚠️ **重要**：两个账号之间必须**已有对话记录**（互相发过消息），否则私信列表里根本找不到这个人，锁定会失败。

读私信还需要 python 依赖：

```powershell
cd tools\douyin
python -m pip install -r requirements.txt
```

## 窗口保活

设置页可填「窗口保活」分钟数（默认 30）：每次发信/读信后把自动关窗时间往后推，避免「隔一会儿再说话」时要重新冷启动。填 0 表示用完就关。

## 数据与日志

| 文件 | 说明 |
|---|---|
| `~/.dsh/douyin/config.json` | 设置（端口、锁定对象、收件箱间隔…）|
| `~/.dsh/douyin/ops.jsonl` | 操作账本（每次发/读/起窗一行）|
| `~/.dsh/douyin/inbox.jsonl` | 收到的私信 |
| `~/.dsh/douyin/inbound-state.json` | 收件箱时间戳（防重复投递）|

登录态只在你的 Edge profile 里，**插件不存账号密码、不进仓库**。

## 定位：一个更好用的自动化聊天窗口

抖音这边能干的事不少，但**没有一件是插件自己就去做**的——都要你明确下指令，我才会动手：

- **私信（发、读、图片、表情）**：可以全自动；新消息会叫醒会话（收件箱轮询，间隔可调）。
- **评论 / @ 人**：第一次会被抖音安全验证拦住，**需要你手动过一次**；过一次后能连续操作。仍然要你下令才做。
- **刷视频 / 推视频 / 发视频**：靠 `tools/douyin/` 里的脚本执行，必须你下令。
- **群发、刷量**：不做。

## 语音视频是「可选扩展」（需要你自己的 TTS）

`douyin_voice_note` / `bin.mjs voice` 依赖一个**本地 TTS 服务**。插件不内置、也不带任何语音服务的密钥——
没配 `ttsUrl` 时这个工具会直接报 `tts-not-configured`，不会静默失败。

自己接入的方式（任选）：

1. 起一个 HTTP TTS：`POST <ttsUrl>`，body `{"text":"...","rate":"-25%","instructions":"..."}`，返回音频二进制；
2. 或者直接用 `bin.mjs voice ... --dry` 生成 mp4，自己发。

配置：`~/.dsh/douyin/config.json` 里 `ttsUrl`（或环境变量 `TTS_URL`）。另外还需要 `ffmpeg` 和 `Pillow`（生成封面用）。

## 已知限制

- 依赖抖音页面结构：改版会失效（报 `no-result`，需要改 `tools/douyin/` 里的选择器）
- 只支持 Windows + Edge
- 发私信是页面自动化，偶发「服务端有记录、对方没收到」，重要内容别只发一次
- 一次只允许一个操作（脚本内部有锁）
- 窗口停在推荐页时要先导航到私信页，发一条可能要几十秒

## 合规提醒

这是给**个人本机使用**的工具，不是刷量/养号工具。使用前请确认用法符合抖音用户协议与当地法律；不要用于群发、骚扰、抓取他人隐私。账号风险自负。

## 版本与更新

- 当前版本：**2.0.1**
- 每个版本的改动（新增/修复/已知）见 [CHANGELOG.md](CHANGELOG.md)
- 发版流程：改 `package.json` 的 version + `index.js` 的 PLUGIN_VERSION + 补 CHANGELOG → `git tag -a vX.Y.Z -m "..."` → `git push origin vX.Y.Z`

## License

MIT
