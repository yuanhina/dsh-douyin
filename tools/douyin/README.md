# 抖音相关脚本

所有脚本都要求那个可见的 Edge 窗口开着（调试端口 9222），**不要用无头实例**——无头发的东西别人看不见。

## 快捷系统（只用本机 Edge，三个 PowerShell）

路径只在 `env.ps1` 里写一遍（端口、Edge、浏览器配置、输出目录），其余脚本都从它取。

```
powershell -ExecutionPolicy Bypass -File tools\douyin\start.ps1 -Recommend   # 起窗口并切到推荐流
powershell -ExecutionPolicy Bypass -File tools\douyin\stop.ps1             # 关窗口，确认端口释放
```

- `start.ps1`：窗口没开就用 Edge 起一个（带调试端口和既有配置，登录态沿用），等到 9222 通；`-Recommend` 会顺带点进推荐流，因为抖音默认落在 `/jingxuan` 精选网格，那页没有 `feed-active-video`，直接刷会拿到 0 条。
- `stop.ps1`：按命令行里的配置路径精确匹配 Edge 进程，杀掉后确认端口释放。
- `open-recommend.mjs`：单独切换推荐流用；已经在流里就什么都不点。

## 脚本

| 脚本 | 作用 | 用法 |
| --- | --- | --- |
| `dm.mjs` | 在可见窗口里发文字私信（点开会话 → 写正文 → 回车 → 回读核实） | `node tools\douyin\dm.mjs "<正文>" [昵称] [端口]` |
| `idle-close.mjs` | 私信聊完留 5 分钟再关窗；`dm.mjs` 会在后台拉起它，锁被占着就等 | 由 `dm.mjs` 自动调，不手动跑 |
| `feed-scan.mjs` | 刷推荐流，抽昵称/文案/时长/赞评藏转/作品 ID | `node tools\douyin\feed-scan.mjs <条数> 9222` |
| `nav.mjs` | 在 9222 窗口里导航到指定页面 | `node tools\douyin\nav.mjs <url> 9222` |
| `open-comment-box.mjs` | 把评论输入框挂载出来（滚到占位文字再点一下） | `node tools\douyin\open-comment-box.mjs 9222` |
| `at-and-publish.mjs` | 真 @ 某人并发布评论 | `node tools\douyin\at-and-publish.mjs <昵称> <正文>` |
| （整屏截图已并入 `tools\win\capture.ps1 -Target screen`，2026-12-03） | — | — |
| `peek.mjs` | 看当前页面是什么（地址、标题、登录态） | `node tools\douyin\peek.mjs 9222` |
| `cdp-probe.mjs` | 体检：9222 是否活着、页面是什么、cookie 多少 | `node tools\douyin\cdp-probe.mjs 9222` |
| `lib-cursor.mjs` | 页面里那个红点光标（被 at-and-publish 引用） | 不单独跑 |

## 发评论的完整顺序

1. `nav.mjs` 打开目标视频页
2. `open-comment-box.mjs` 让输入框出现（**光滚不点，永远没有输入框**）
3. `at-and-publish.mjs` 打 @、选人、发正文、回车发布
4. 发完看回显；不确定就重开页面看评论列表，别在「结果未知」时连发

## 注意

- 名字里带不可见字符，匹配用 `startsWith`，别用等号。
- 必须校验到 `douyin_mention_word` 芯片才算真 @，没有芯片就别发。
- 发送按钮用颜色找不到，**回车最稳**。
- 截图落在 `_douyin\shots`。
| `grab-video.mjs` | 一条命令拿全：后台标签取地址 → 下载 → ffmpeg 抽帧+抽音频（不截屏、不抢焦点）；**遇到 blob:/MSE 流会提示改用 attach-frames** | `node tools\douyin\grab-video.mjs <链接> <帧前缀> 9222 --asr` |
| `attach-frames.mjs` | blob:/MSE 视频的退路：连**前台可见**的标签，按时间点 seek + canvas 抓帧，并写 `<前缀>.times.json` | `node tools\douyin\attach-frames.mjs <targetId> <帧前缀> <张数> 9222` |
| `slideshow.mjs` | 把帧拼成带时间戳/声音注记的时间线图版，默认拼完删原件；读到 `.times.json` 就按真实秒数烧 | `node tools\douyin\slideshow.mjs <帧前缀> --every 2` |
| `tab.mjs` | 后台开标签/关标签的工具函数（不抢焦点） | 被上面两个脚本引用 |
| `channel.mjs` | 通道守卫：所有发抖音的脚本都先过它（2 分钟内有转达才算回复，否则要 `--why`；每次记账到 `~/.dsh/douyin/channel.md`） | 由 dm / reply-dm / send-video-dm 自动调用 |

## 2026-12-02 新增（自家链路）

| 文件 | 干什么 |
| --- | --- |
| `im-http.py` | 纯 HTTP 读私信（`--read --peer-sec-uid`），要 `.venv` 里的 curl_cffi |
| `_home.py` | im-http 的家目录/ Cookie 解析 |
| `dm-emoji.mjs` | 取最后一条表情的**原图**（页面内同源 fetch → base64） |
| `ensure-edge.mjs` | 9222 没开就自己起（必须同步起，后台起的会被作业对象带走） |

收发链路：`dsh-dash` 每 5 秒用 `.venv` 跑 `im-http.py` → 写 `_douyin\dm-inbox.jsonl` → 同一插件 `agent.followup` 叫醒。
刷抖音那个插件（`dsh-douyin-scroll`）**已于 2026-12-02 卸载**，它带的 `douyin_*` 工具全部不可用。
