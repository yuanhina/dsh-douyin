/**
 * 通道守卫 —— 「分错通道」第 5 次之后升级成的东西（2026-11-30）
 *
 * 教训：靠「我记得在哪儿说话」没用，靠 `--relay` 这种我自己填的参数也没用
 * （我给自己开过证明）。所以这里改成两条硬规则 + 一本账：
 *
 *   1. 三分钟内有私信转达进来（邮箱 `_douyin\dm-inbox.jsonl` 里有新行）→ 视为「回抖音」，放行。
 *   2. 没有转达但仍要发 → 必须带 --why "<理由>"，而且这个理由会写进
 *      logs\channel.md，事后一查就知道是不是他又说过「发抖音」。
 *      没理由 → 直接拒绝。
 *
 * 所有往抖音发东西的脚本（dm.mjs / reply-dm.mjs / send-video-dm.mjs）都必须先过这里。
 */
import fs from 'node:fs'
import path from 'node:path'

const WS = path.dirname(HOME)
const INBOX = path.join(WS, '_douyin', 'dm-inbox.jsonl')
const LEDGER = path.join(HOME, 'logs', 'channel.md')
const RELAY_WINDOW_MS = 3 * 60 * 1000

/** 最近一条私信到达距今多少毫秒（读不到返回 null） */
export function lastRelayAgeMs() {
  let t = 0
  try {
    const lines = fs.readFileSync(INBOX, 'utf8').split(/\r?\n/).filter(Boolean)
    const last = lines[lines.length - 1] || ''
    try {
      const m = JSON.parse(last)
      if (m && m.at) t = Date.parse(m.at)
    } catch { /* 末行可能是半行 */ }
  } catch { /* 收件箱不存在 */ }
  if (!Number.isFinite(t) || !t) {
    try { t = fs.statSync(INBOX).mtimeMs } catch { /* 也没有 */ }
  }
  return t ? Date.now() - t : null
}

/**
 * 判断这次发送是否允许。
 * @returns {{ok: true, via: string} | {ok: false, blocked: string, hint: string}}
 */
export function checkChannel(argv) {
  const whyIdx = argv.indexOf('--why')
  const why = whyIdx >= 0 ? (argv[whyIdx + 1] || '').trim() : ''
  const age = lastRelayAgeMs()

  if (age !== null && age <= RELAY_WINDOW_MS) {
    return { ok: true, via: 'relay', why: why || '刚进来的私信' }
  }

  if (!why) {
    const mins = age === null ? '读不到收件箱' : `${Math.round(age / 60000)} 分钟前`
    return {
      ok: false,
      blocked: 'no-reason',
      hint: `最近没有刚进来的私信（${mins}）。要主动发就必须带 --why "<他为什么让我发>"，并会记账。`,
    }
  }

  return { ok: true, via: 'proactive', why }
}

/** 记一笔通道账 */
export function ledger(kind, nick, text, info) {
  try {
    fs.mkdirSync(path.dirname(LEDGER), { recursive: true })
    const stamp = new Date().toLocaleString('zh-CN', { hour12: false })
    const body = String(text).replace(/\s+/g, ' ').slice(0, 80)
    fs.appendFileSync(
      LEDGER,
      `- ${stamp} · ${kind} → ${nick} · ${info.via}${info.why ? `（${info.why}）` : ''} · ${body}\n`,
      'utf8',
    )
  } catch { /* 记账失败不挡发送 */ }
}

/** 给脚本用：不通过就打印并退出 */
export function enforceOrExit(argv, kind, nick) {
  const res = checkChannel(argv)
  if (!res.ok) {
    console.log(JSON.stringify(res))
    process.exit(3)
  }
  return res
}
