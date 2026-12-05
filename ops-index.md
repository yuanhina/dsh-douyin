# 抖音插件 · 操作索引（ops-index）

> 这份索引随插件分发：用户装上后，agent 每轮能看到下面「精简版」，需要全量时调 `douyin_ops` 工具。
> 目的：让 agent 知道「这个插件+配套脚本到底能干什么、怎么调、什么必须用户下指令」，不靠猜。

## 一、能自动做的

- **发私信**：`douyin_dm_send`（只在用户明确要求时调用）
- **读私信**：`douyin_dm_read`（含图片/表情/视频消息，未读到时显示占位）
- **取媒体原文件**：`douyin_media_fetch`（image / emoji）
- **收件箱叫醒**：插件自己每 5–600 秒轮询；收到消息（含图片/表情/视频）会推进会话
- **状态自检**：`douyin_status`（含 usage 字段）
- **窗口**：`douyin_window`（起窗后自动预热消息面板）
- **会话对象**：`douyin_peer_list` / `douyin_peer_bind` / `douyin_peer_unbind`

## 二、必须用户下指令才做

- **评论 / @ 人**：脚本 `comment-on-modal.mjs`、`at-and-publish.mjs`；第一次会被抖音安全验证拦住，**验证码插件点不了，需要用户手动过一次**，过一次后能连续操作
- **刷视频 / 扫推荐**：`feed-scan.mjs`、`open-recommend.mjs`
- **发视频作品**：`publish-video.mjs`
- **发卡片**：`share-card.mjs`

## 三、配套脚本速查（tools/douyin/）

| 想干什么 | 命令 |
|---|---|
| 发私信 | `dm.mjs "<正文>" <昵称> <端口> --why "<原因>"` |
| 发视频/文件（也用来发语音） | `send-video-dm.mjs <文件> <端口> <昵称> --why "<原因>"` |
| 读私信（HTTP，不需窗口） | `im-http.py --read --limit N --include-nontext` |
| 抓聊天图片 | `dm-media.mjs <昵称> <端口>` |
| 抓表情原图 | `dm-emoji.mjs <昵称> <端口>` |
| 抽帧 / 拼时间线图版（幻灯片） | `grab-video.mjs` → `slideshow.mjs` |
| 抓音轨 / 转写 | `grab-audio.mjs` |
| 起窗 / 关窗 | `start.ps1` / `stop.ps1` |
| 看当前页面 | `peek.mjs` |

## 四、语音（发语音的正确做法）

抖音私信发不了纯音频。要「发语音」：
1. TTS 生成 mp3（本地语音桥）
2. ffmpeg 把 mp3 + 一张封面图合成 mp4
3. `send-video-dm.mjs` 发出去

**注意**：TTS 不要把语气压太低（会撞音高门槛，直接没声）；哄睡版用「放慢、温和、不上扬」。

## 五、边界（必须遵守）

- 不得主动私聊、不得群发、不得刷量
- 评论/@/发视频/刷推荐一律等用户指令
- 发信必须带原因（`--why`），会记账
- 账号凭据不进插件、不进仓库；登录态只在本机浏览器 profile

## 六、已知限制

- 依赖抖音页面结构，改版会失效（报 `no-result`）
- 只支持 Windows + Edge
- 私信视频目前只能取到封面帧（要看本体待下个版本）
- 发私信偶发「服务端有记录、对方没收到」，重要内容别只发一次

## 七、精简版（每轮注入给 agent 的那段）

```
【抖音通道】私信/读信/取图 = 插件工具，可自动；发语音 = TTS→mp3→mp4→send-video-dm；
评论/@/发视频/刷推荐 = 脚本，必须用户下指令（评论/@ 首次需人工过验证）；
不得主动私聊/群发。全量索引：调 douyin_ops。数据目录 ~/.dsh/douyin。
```
