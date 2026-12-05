#!/usr/bin/env node
/**
 * 清理看视频留下的截图 —— 2026-11-29 他要求的
 *
 * 「不过得在关于这段对话内容结束后自动删除截图」。
 * 规矩：一段对话（一个话题）聊完，把这一轮抽的帧和联系图删掉，别留着。
 *
 * 用法：
 *   node tools\douyin\clean-shots.mjs            删 _douyin\shots 下所有抽帧图和联系图
 *   node tools\douyin\clean-shots.mjs --keep-now  只删 30 分钟前的（正在看的留着）
 *   node tools\douyin\clean-shots.mjs --dry       只看要删什么，不真删
 *
 * 只动两类：*-sheet*.jpg（联系图）和 _douyin\shots 下带数字编号的帧。
 * 不动别的截图（收件箱图、仪表盘截图那些）。
 */
import fs from 'node:fs'
import path from 'node:path'

const WS = path.dirname(HOME)
const DIR = path.join(WS, '_douyin', 'shots')
const args = process.argv.slice(2)
const dry = args.includes('--dry')
const keepNow = args.includes('--keep-now')

if (!fs.existsSync(DIR)) {
  console.log(JSON.stringify({ ok: true, removed: 0, note: '目录不存在' }))
  process.exit(0)
}

const isTarget = (name) => {
  if (/-sheet\d*\.jpg$/i.test(name)) return true        // 联系图
  if (/-\d{2,4}\.jpg$/i.test(name)) return true          // 抽帧：前缀-01、前缀-0010 这类
  return false
}

const now = Date.now()
const removed = []
const kept = []
for (const name of fs.readdirSync(DIR)) {
  if (!isTarget(name)) continue
  const full = path.join(DIR, name)
  let st
  try { st = fs.statSync(full) } catch { continue }
  if (!st.isFile()) continue
  if (keepNow && now - st.mtimeMs < 30 * 60 * 1000) { kept.push(name); continue }
  if (!dry) { try { fs.unlinkSync(full) } catch { continue } }
  removed.push(name)
}

console.log(JSON.stringify({ ok: true, dry, removed: removed.length, kept: kept.length, files: removed.slice(0, 20) }, null, 2))
