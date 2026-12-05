/**
 * 全部路径与默认昵称的唯一来源。
 *
 * 默认把「数据目录」放在当前工作目录下的 _douyin/；
 * 想放别处就设环境变量 DOUYIN_HOME（绝对路径）。
 * 同级脚本（lock.mjs / idle-close.mjs 等）用 HERE 定位，跟着仓库走。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const HOME = process.env.DOUYIN_HOME || path.join(process.cwd(), '_douyin')
export const WS = path.dirname(HOME)          // 兼容老脚本里「workspace 根」的用法
export const PORT = Number(process.env.DOUYIN_PORT || 9222)
export const NICK = process.env.DOUYIN_NICK || ''

/** 数据目录下的子路径 */
export const sub = (...parts) => path.join(HOME, ...parts)
