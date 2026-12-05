window.__ModuleLoader__.load({
  id: '@local/dsh-douyin',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const BASE = '/dsh-douyin'

    async function getStatus() {
      try { const r = await fetch(BASE + '/status', { cache: 'no-store' }); return await r.json() } catch { return null }
    }
    async function post(p, body) {
      try {
        const r = await fetch(BASE + p, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {})
        })
        return await r.json()
      } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
    }

    const card = {
      border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14))',
      borderRadius: 10, padding: '12px 14px', marginBottom: 12
    }
    const label = { opacity: 0.6, fontSize: 12, marginBottom: 6 }
    const rowStyle = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, lineHeight: '22px' }
    const mono = { fontFamily: 'Consolas, monospace', wordBreak: 'break-all' }
    const inputStyle = {
      width: '100%', fontSize: 12, padding: '3px 8px', borderRadius: 6,
      border: '1px solid rgba(255,255,255,.18)', background: 'rgba(0,0,0,.25)', color: 'inherit'
    }
    const btnStyle = (disabled) => ({
      cursor: disabled ? 'default' : 'pointer', fontSize: 12, lineHeight: '20px', color: 'inherit',
      background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.16)',
      borderRadius: 6, padding: '2px 10px', marginRight: 6, opacity: disabled ? 0.5 : 1
    })
    const hint = { fontSize: 11, opacity: 0.5, marginTop: 4, lineHeight: '17px' }

    function kv(k, v, ok) {
      return h('div', { style: rowStyle },
        h('span', { style: { opacity: 0.62 } }, k),
        h('span', { style: { ...mono, color: ok === false ? '#ff9b9b' : ok === true ? '#8ce4a8' : 'inherit' } }, String(v))
      )
    }

    function Settings() {
      const [st, setSt] = useState(null)
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [port, setPort] = useState(9222)
      const [edgePath, setEdgePath] = useState('')
      const [allowSend, setAllowSend] = useState(true)
      const [bindUid, setBindUid] = useState('')
      const [bindNick, setBindNick] = useState('')
      const [testText, setTestText] = useState('这是一条来自 DSH 抖音插件的测试消息')
      const [msgs, setMsgs] = useState(null)
      const [peers, setPeers] = useState(null)
      const [inbEvery, setInbEvery] = useState(5)
      const [inbOn, setInbOn] = useState(true)
      const [inbLabel, setInbLabel] = useState('对方')
      const [keepAlive, setKeepAlive] = useState(30)

      const load = async () => {
        const d = await getStatus()
        setSt(d)
        if (d && d.inbound) {
          setInbEvery(Math.max(5, Math.round((Number(d.inbound.everyMs) || 10000) / 1000)))
          setInbOn(d.inbound.enabled !== false)
          setInbLabel(String(d.inbound.label || '对方'))
        }
        if (d && d.keepAliveMinutes !== undefined) {
          setKeepAlive(Number(d.keepAliveMinutes) || 0)
        }
        if (d && d.config) {
          setPort(d.config.port)
          setEdgePath(d.config.edgePath || '')
          setAllowSend(d.config.allowSend !== false)
        }
      }
      useEffect(() => { load() }, [])
      useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t) }, [note])

      const saveInbox = async () => {
        setBusy(true)
        const r = await post('/action', { action: 'inbound', inbound: { enabled: inbOn, label: inbLabel.trim() || '对方', everyMs: Math.max(5, Number(inbEvery) || 5) * 1000 } })
        setNote(r.ok ? ('收件箱：' + (inbOn ? '开' : '关') + '，每 ' + Math.max(5, Number(inbEvery) || 5) + ' 秒抓一次') : ('失败：' + (r.error || '')))
        await load(); setBusy(false)
      }

      const save = async () => {
        setBusy(true)
        const r = await post('/config', { port, edgePath, allowSend, keepAliveMinutes: Math.max(0, Math.min(600, Number(keepAlive) || 0)) })
        setNote(r.ok ? '设置已保存' : ('失败：' + (r.error || '')))
        await load(); setBusy(false)
      }
      const act = async (action, extra) => {
        setBusy(true)
        const r = await post('/action', { action, ...(extra || {}) })
        if (action === 'read' && r.ok) setMsgs(r.messages || [])
        if (action === 'list-peers' && r.ok) setPeers(r.data.conversations || [])
        setNote(r.ok ? ('完成：' + action) : ('失败：' + (r.error || '') + (r.hint ? ' — ' + r.hint : '')))
        await load(); setBusy(false)
      }
      const bind = async () => {
        setBusy(true)
        const r = await post('/action', { action: 'bind-peer', uid: bindUid.trim(), nick: bindNick.trim() })
        setNote(r.ok ? ('已锁定：' + r.data.peer.nick) : ('失败：' + (r.error || '') + (r.hint ? ' — ' + r.hint : '')))
        await load(); setBusy(false)
      }
      const unbind = async () => {
        setBusy(true)
        const r = await post('/action', { action: 'unbind-peer' })
        setNote(r.ok ? '已解除锁定' : '失败')
        await load(); setBusy(false)
      }

      const checks = (st && st.checks) || {}
      const peer = st && st.peer

      return h('div', null,
        h('div', { style: { fontSize: 16, fontWeight: 600, marginBottom: 10 } }, '抖音通道'),
        h('div', { style: { fontSize: 12, opacity: 0.6, marginBottom: 12 } },
          '只做「对话」：发私信、读私信、看图与表情。没有你的指令不会主动私聊任何人。'),

        h('div', card,
          h('div', label, '现在'),
          kv('版本', (st && st.version) || '—'),
          kv('Edge', checks.edgePath || '没找到', Boolean(checks.edgePath)),
          kv('脚本目录', checks.toolsDir || '—'),
          kv('端口', checks.port, checks.portOpen),
          kv('登录态', st && st.login && st.login.loggedIn ? '已登录（浏览器里）' : '没登录（起窗后扫码）', Boolean(st && st.login && st.login.loggedIn)),
          kv('登录态文件', st && st.cookie && st.cookie.exists ? ('有（' + (st.cookie.ageHours || 0) + ' 小时前同步）') : '没有', Boolean(st && st.cookie && st.cookie.exists)),
          note ? h('div', { style: { marginTop: 8, fontSize: 12, opacity: 0.85 } }, note) : null
        ),

        h('div', card,
          h('div', label, '会话对象（昵称必填，uid 可选）'),
          peer
            ? h('div', null,
                kv('昵称', peer.nick),
                kv('uid', peer.uid),
                kv('锁定于', String(peer.lockedAt || '').slice(0, 19).replace('T', ' ')),
                h('div', { style: { marginTop: 8 } },
                  h('button', { style: btnStyle(busy), onClick: unbind, disabled: busy }, '解除锁定')
                ),
                h('div', hint, '锁定后只能给这个人发；读私信也读这个人的会话。'),
                h('div', { style: { fontSize: 12, opacity: 0.75, lineHeight: '18px', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,200,80,.10)', border: '1px solid rgba(255,200,80,.25)', marginTop: 8 } }, '提醒：两个账号之间必须已有对话记录，否则找不到对方。')
              )
            : h('div', null,
                h('div', { style: { fontSize: 12, opacity: 0.7, marginBottom: 8 } }, '还没锁定：填一个昵称就行（uid 可以不填）'),
                h('div', { style: { fontSize: 12, opacity: 0.75, lineHeight: '18px', padding: '6px 8px', borderRadius: 6, background: 'rgba(255,200,80,.10)', border: '1px solid rgba(255,200,80,.25)', marginBottom: 8 } }, '提醒：两个账号之间必须**已有对话记录**（互相发过消息），否则找不到对方。'),
                h('div', { style: { display: 'grid', gap: 8 } },
                  h('div', null, h('button', { style: btnStyle(busy), onClick: () => act('list-peers', { limit: 10 }), disabled: busy }, '列出最近会话')),
                  peers
                    ? h('div', { style: { border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, padding: '6px 8px', maxHeight: 180, overflow: 'auto' } },
                        peers.length
                          ? h('div', null, ...peers.map((p, i) => h('div', {
                              key: i,
                              onClick: () => setBindUid(p.uid),
                              style: { fontSize: 12, lineHeight: '22px', cursor: 'pointer', opacity: bindUid === p.uid ? 1 : 0.8, fontFamily: 'Consolas, monospace' }
                            }, (bindUid === p.uid ? '● ' : '○ ') + p.uid + '  ' + String(p.lastAt || '').slice(0, 16) + '  ' + String(p.lastText || '').slice(0, 24))))
                          : h('div', { style: { fontSize: 12, opacity: 0.5 } }, '没有会话')
                      )
                    : null,
                  h('input', { style: inputStyle, placeholder: '对方昵称（私信列表里显示的名字，必填）', value: bindNick, onChange: (e) => setBindNick(e.target.value) }),
                  h('input', { style: inputStyle, placeholder: '对方 uid（可留空；填了读信只读这个人）', value: bindUid, onChange: (e) => setBindUid(e.target.value) }),
                  h('div', null, h('button', { style: btnStyle(busy), onClick: bind, disabled: busy }, '校验并锁定')),
                  h('div', hint, '昵称会用「干跑一次发送」校验能不能找到这个会话；uid 只在填了时才校验并用于精确读信。')
                )
              )
        ),

        h('div', card,
          h('div', label, '设置'),
          h('div', { style: { display: 'grid', gap: 8 } },
            h('div', null,
              h('div', { style: { fontSize: 11, opacity: 0.55, marginBottom: 3 } }, 'Edge 路径（留空=自动探测）'),
              h('input', { style: inputStyle, value: edgePath, onChange: (e) => setEdgePath(e.target.value) })
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
              h('span', { style: { fontSize: 11, opacity: 0.55 } }, '端口'),
              h('input', {
                type: 'number', min: 1024, max: 65535, value: port,
                onChange: (e) => setPort(Number(e.target.value) || 9222),
                style: { ...inputStyle, width: 90 }
              }),
              h('label', { style: { fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 } },
                h('input', { type: 'checkbox', checked: allowSend, onChange: (e) => setAllowSend(e.target.checked) }),
                '允许发私信'
              ),
              h('span', { style: { fontSize: 11, opacity: 0.55 } }, '窗口保活'),
              h('input', {
                type: 'number', min: 0, max: 600, value: keepAlive,
                onChange: (e) => setKeepAlive(Math.max(0, Math.min(600, Number(e.target.value) || 0))),
                style: { ...inputStyle, width: 80 }
              }),
              h('span', { style: { fontSize: 11, opacity: 0.55 } }, '分钟'),
              h('button', { style: btnStyle(busy), onClick: save, disabled: busy }, '保存')
            )
          )
        ),

        h('div', card,
          h('div', label, '操作'),
          h('div', null,
            h('button', { style: btnStyle(busy), onClick: () => act('open'), disabled: busy }, '起窗口'),
            h('button', { style: btnStyle(busy), onClick: () => act('close'), disabled: busy }, '关窗口'),
            h('button', { style: btnStyle(busy), onClick: () => act('refresh-cookie'), disabled: busy }, '同步登录态'),
            h('button', { style: btnStyle(busy), onClick: () => act('read'), disabled: busy }, '读最近 10 条')
          ),
          h('div', hint, '起的是「可见窗口 + 独立 profile」：任务栏里能看到，登录态跟日常 Edge 分开。保活 = 发/读之后窗口多久才允许自动关（0=每次用完就关）。'),
          h('div', { style: { marginTop: 10, display: 'flex', gap: 6 } },
            h('input', { style: { ...inputStyle, flex: 1 }, value: testText, onChange: (e) => setTestText(e.target.value) }),
            h('button', { style: btnStyle(busy), onClick: () => act('test-send', { text: testText }), disabled: busy }, '测试发一条')
          ),
          h('div', hint, '测试会真的发出去（发给锁定的对象）。'),
          msgs
            ? h('div', { style: { marginTop: 10 } },
                h('div', { style: { fontSize: 11, opacity: 0.55, marginBottom: 4 } }, '最近私信'),
                msgs.length
                  ? h('div', null, ...msgs.slice(-10).map((m, i) => h('div', {
                      key: i, style: { fontSize: 12, opacity: 0.8, lineHeight: '20px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
                    }, `· ${String(m.time || '').slice(0, 16)} ${m.from === 'me' ? '我' : '对方'}: ${String(m.text || '').slice(0, 50)}`)))
                  : h('div', { style: { fontSize: 12, opacity: 0.5 } }, '没有消息')
              )
            : null
        ),

        h('div', card,
          h('div', label, '收件箱（你发抖音 → 叫醒我）'),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h('label', { style: { fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', { type: 'checkbox', checked: inbOn, onChange: (e) => setInbOn(e.target.checked) }),
              '开启'
            ),
            h('span', { style: { fontSize: 11, opacity: 0.55 } }, '间隔'),
            h('input', {
              type: 'number', min: 5, max: 600, value: inbEvery,
              onChange: (e) => setInbEvery(Math.max(5, Math.min(600, Number(e.target.value) || 5))),
              style: { ...inputStyle, width: 90 }
            }),
            h('span', { style: { fontSize: 11, opacity: 0.55 } }, '秒'),
            h('span', { style: { fontSize: 11, opacity: 0.55 } }, '显示名'),
            h('input', {
              value: inbLabel,
              onChange: (e) => setInbLabel(e.target.value),
              placeholder: '对方',
              style: { ...inputStyle, width: 90 }
            }),
            h('button', { style: btnStyle(busy), onClick: saveInbox, disabled: busy }, '保存'),
            h('button', { style: btnStyle(busy), onClick: () => act('inbox-check'), disabled: busy }, '立即抓一次')
          ),
          h('div', hint, '显示名决定消息前缀：「显示名 + 在抖音说：」。改完立即生效。收件箱已收 ' + ((st && st.inbox && st.inbox.lines) || 0) + ' 条，最后一条 ' + String((st && st.inbox && st.inbox.lastAt) || '—').slice(0, 19).replace('T', ' '))
        ),

        h('div', card,
          h('div', label, '使用说明（看一遍再用）'),
          h('div', { style: { fontSize: 12, lineHeight: '20px', opacity: 0.82 } },
            h('div', { style: { marginBottom: 6, fontWeight: 600 } }, '定位：一个更好用的自动化聊天窗口。'),
            h('div', { style: { marginBottom: 8, opacity: 0.85 } }, '下面这些功能都有，但都不是自动去做的——必须你明确下指令，我才会动手。'),
            h('div', null, '· 私信（发、读、图片、表情）：可以全自动，有新消息会叫醒会话。'),
            h('div', null, '· 评论 / @ 人：第一次会被安全验证拦住，需要你手动过一次；之后能连续操作。仍然要你下令才做。'),
            h('div', null, '· 刷视频 / 推视频 / 发视频：靠脚本执行，必须你下令。'),
            h('div', null, '· 群发、刷量：不做。'),
            h('div', { style: { marginTop: 8, opacity: 0.85 } }, '一句话：能干的事不少，但没有一件是我自己就去干的。')
          )
        ),
        h('div', card,
          h('div', label, '现状（v2.0.4）'),
          h('div', { style: { fontSize: 12, lineHeight: '20px', opacity: 0.85 } },
            h('div', null, '· 可自动：私信收发、看图/表情、收件箱叫醒、窗口保活与守护'),
            h('div', null, '· 需下令：评论 / @（首次要人工过验证）、发视频、刷推荐、发文件、幻灯片、语音条'),
            h('div', null, '· 外部依赖：Edge、Python 3（curl_cffi + Pillow）、ffmpeg；语音条还额外需要本机 TTS 服务（ttsUrl，未配则报 tts-not-configured）'),
            h('div', null, '· 已知限制：私信视频只能取封面帧；抖音改版会失效；冷启动约 18 秒')
          )
        ),

        h('div', card,
          h('div', label, '免责声明'),
          h('div', { style: { fontSize: 12, lineHeight: '20px', opacity: 0.8 } },
            h('div', null, '1. 本插件是个人使用的页面自动化工具，与抖音官方无关；自动化操作可能触发平台风控、安全验证或功能限制，账号风险由使用者自负。'),
            h('div', null, '2. 请遵守抖音用户协议与当地法律：不要群发、刷量、骚扰、抓取他人隐私数据。'),
            h('div', null, '3. 插件不保存账号密码、不导出登录态；登录信息只在你自己本机的 Edge profile 里。'),
            h('div', null, '4. 私信可能偶发丢失（服务端有记录、对方没收到），重要内容请勿只发一次。'),
            h('div', null, '5. 页面结构一变，部分功能就会失效，需要更新版本或改选择器。')
          )
        ),
        h('div', card,
          h('div', label, '最近操作'),
          (st && st.recent && st.recent.length)
            ? h('div', null, ...st.recent.map((o, i) => h('div', {
                key: i, style: { fontSize: 11, opacity: 0.7, fontFamily: 'Consolas, monospace' }
              }, `${String(o.at || '').slice(11, 19)}  ${o.op}  ${o.ok ? '✓' : '✗ ' + (o.error || '')}`)))
            : h('div', { style: { fontSize: 12, opacity: 0.5 } }, '还没有操作记录')
        ),

        h('div', { style: { fontSize: 11, opacity: 0.45, lineHeight: '18px' } },
          '数据目录：~/.dsh/douyin（设置 + 操作记录）。登录态只在你本机的 Edge profile 里，插件不存账号密码。',
          h('br'),
          '回滚：把插件目录换回你备份的旧版本，再重启 DSH。'
        )
      )
    }

    function apply(ctx) {
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'douyin',
        order: 46,
        label: () => '抖音私信'
      }, () => h(Settings)))
    }

    return { inject: ['slots'], apply }
  }
})
