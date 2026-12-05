/**
 * 回抖音消息专用入口 —— 2026-11-29 加的闸，2026-11-30 补硬，2026-12-02 换判据
 *
 * 为什么有两次：同一天我把该在界面上的回答发去了抖音好几次，
 * 最后一次连闸都拦不住——因为 `--relay` 是我自己填的，等于自己给自己开证明。
 *
 * 现在不认我说的，认收件箱：`_douyin\dm-inbox.jsonl` 最后一行是三分钟内的，
 * 才算「回抖音」。判据跟 dm.mjs 共用 `channel.mjs` 那一份，不各写一套
 * （12-02 换自家通道后，原来的 chat-watch.log 断更，这个脚本曾一直退 4）。
 *
 * 主动找他（定时问候、叫醒、汇报进展）不算「回」，继续用 dm.mjs。
 *
 * 用法：node tools\douyin\reply-dm.mjs "<正文>" [昵称] [端口] [--why "<理由>"]
 *       正文有引号/换行：node tools\douyin\reply-dm.mjs --relay-file <路径> [昵称] [端口]
 */
import { NICK } from './paths.mjs'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { enforceOrExit } from './channel.mjs'

const WS = path.dirname(HOME)
const argv = process.argv.slice(2)

// --relay-file <路径>：正文从文件读，避免命令行把英文双引号当边界截断（2026-12-01 连踩两次）
let fromFile = ''
const fi = argv.indexOf('--relay-file')
if (fi >= 0) {
  try { fromFile = fs.readFileSync(argv[fi + 1], 'utf8').trim() } catch (e) {
    console.log(JSON.stringify({ ok: false, error: '读不到 --relay-file：' + String(e.message || e) }))
    process.exit(2)
  }
}

// 位置参数：跳过 --relay-file / --why 和它们后面那个值
const positional = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--relay-file' || a === '--why') { i += 1; continue }
  if (a.startsWith('--')) continue
  positional.push(a)
}

const text = String(fromFile || positional[0] || '').replace(/\r?\n+/g, '　')   // 换行会被当回车，一条变几条（2026-12-01）
const nick = positional[1] || process.env.DOUYIN_NICK || ''
const port = positional[2] || '9222'

if (!text) {
  console.log(JSON.stringify({ ok: false, error: '需要正文' }))
  process.exit(1)
}

// 通道守卫：刚进来的私信就放行；否则必须带 --why，并记账（跟 dm.mjs 同一道闸）
enforceOrExit(argv, '私信', nick)

const wy = argv.indexOf('--why')
const args = [text, nick, port]
if (wy >= 0 && argv[wy + 1]) args.push('--why', argv[wy + 1])

const r = spawnSync(process.execPath, ['tools/douyin/dm.mjs', ...args], {
  cwd: WS,
  encoding: 'utf8',
})
process.stdout.write(r.stdout || '')
if (r.stderr) process.stderr.write(r.stderr)
process.exit(r.status ?? 1)
