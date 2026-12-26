import { describe, expect, it } from 'vitest'
import { classifyGuestbookBody, normalizeGuestbookBody } from '@/lib/moderation'

describe('normalizeGuestbookBody', () => {
  it('统一换行并去掉首尾空白', () => {
    expect(normalizeGuestbookBody('  第一行\r\n第二行\r\n\r\n\r\n第三行  ')).toBe('第一行\n第二行\n\n第三行')
  })

  it('去掉控制字符（保留换行与制表符再压缩成空格）', () => {
    expect(normalizeGuestbookBody('\u0000\u0007你好\u001f\t\t世界\u007f')).toBe('你好 世界')
  })

  it('去掉零宽字符，避免绕过关键词匹配', () => {
    expect(normalizeGuestbookBody('微\u200b信\u200d号')).toBe('微信号')
  })

  it('连续空白压缩为一个空格', () => {
    expect(normalizeGuestbookBody('a    b\tc')).toBe('a b c')
  })
})

describe('classifyGuestbookBody — 正常内容不误伤', () => {
  it('普通中文留言判为可发布', () => {
    for (const body of [
      '这里的排版很舒服，学到了很多。',
      '天气卡片做得真好，动效克制。',
      '我把微信头像换成新的了', // 单说「微信头像」不应算联系方式
      'QQ 空间早就没人用了',
      '这个配色的对比度可以再调一下',
    ]) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(false)
      expect(result.reasons).toEqual([])
    }
  })
})

describe('classifyGuestbookBody — 风险内容进待审', () => {
  it('命中 URL', () => {
    const result = classifyGuestbookBody('看看这个 https://spam.example.org/a?b=1')
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('url')
  })

  it('命中裸域名', () => {
    const result = classifyGuestbookBody('我的站是 best-deal.top 欢迎访问')
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('domain')
  })

  it('命中手机号', () => {
    const result = classifyGuestbookBody('有事打我电话 13800138000')
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('phone')
  })

  it('命中联系方式组合（渠道词 + 账号）', () => {
    for (const body of ['加vx：abc12345', 'telegram @nightowl88', '微信 QQ_9527 私聊', '扣扣:123456789']) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(true)
      expect(result.reasons).toContain('contact')
    }
  })

  it('命中引流/违法词', () => {
    for (const body of ['刷单日结，多劳多得', '代开发票，当天出票', '裸聊加我', '博彩平台稳定盈利', '贷款秒批无抵押']) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(true)
      expect(result.reasons).toContain('solicitation')
    }
  })

  it('空字符串不判定为风险（长度由 schema 兜底）', () => {
    expect(classifyGuestbookBody('').pending).toBe(false)
  })
})

/**
 * v3 扩充的高置信短语（对应 src/lib/moderation.ts 的 STRONG_WORDS）。
 * 本次新增不加入单独的「兼职/贷款/微信/群」等单词（旧词保持不动）；
 * 「上门服务」「内部渠道」也不加；
 * 裸「代考」也不加，避免「时代考验」「古代考古」误伤，改用「代考服务/考试代考/专业代考」。
 */
const NEW_STRONG_WORDS = [
  // 引流/兼职
  '兼职刷单',
  '刷单兼职',
  '刷单返利',
  '刷单日结',
  '在家兼职',
  '轻松日赚',
  '高薪兼职',
  '挂机赚钱',
  // 金融/诈骗
  '征信修复',
  '征信洗白',
  '洗白征信',
  '无抵押贷款',
  '秒批贷款',
  '黑户贷款',
  '无视征信',
  '包装流水',
  '刷流水',
  // 博彩/色情
  '网络博彩',
  '网络赌场',
  '线上赌场',
  '赌球',
  '六合彩',
  '外围女',
  '援交',
  // 其他违法/灰产
  '代考服务',
  '考试代考',
  '专业代考',
  '办假证',
  '办理假证',
  '假证办理',
  '办证刻章',
  '查开房',
  '定位找人',
  '出售个人信息',
  '出售答案',
  '代写论文',
  '论文代写',
  '黑客改分',
  '出售银行卡',
  '出售身份证',
  '出租银行卡',
  '收购银行卡',
  // 联系方式短语
  '私信我',
  '加我v',
  '加我vx',
  '加我wx',
  '加我qq',
]

describe('classifyGuestbookBody — v3 新增强词逐条命中', () => {
  it.each(NEW_STRONG_WORDS)('“%s”单独出现即进待审', (word) => {
    const result = classifyGuestbookBody(word)
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('solicitation')
  })
})

describe('classifyGuestbookBody — v3 联系方式组合与符号', () => {
  it('扫码加微信 / 扫码加好友 / 私信我', () => {
    for (const body of ['扫码加微信，备注来意', '扫码加好友聊聊', '私信我了解详情']) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(true)
    }
    // 扫码加微信同时命中已有强词「加微信」；扫码加好友只由组合规则命中。
    expect(classifyGuestbookBody('扫码加好友聊聊').reasons).toContain('contact')
    expect(classifyGuestbookBody('扫码加好友聊聊').reasons).not.toContain('url')
  })

  it('加我v / 加我V / 加我vx / 加我wx / 加我qq', () => {
    for (const body of ['加我V，备注来意', '加我v', '加我vx', '加我wx', '加我qq']) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(true)
      expect(result.reasons).toContain('solicitation')
    }
  })

  it('联系方式里的点号仍是账号字符（微信：abc.12345）', () => {
    const result = classifyGuestbookBody('微信：abc.12345')
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('contact')
  })

  it('反斜杠作为分隔符也能命中联系方式（微信\\abc12345）', () => {
    const result = classifyGuestbookBody('微信\\abc12345')
    expect(result.pending).toBe(true)
    expect(result.reasons).toContain('contact')
  })

  it('URL 中的点号/反斜杠仍判为 url', () => {
    for (const body of ['https://spam.example.org/a?b=1', 'http://spam.example.org/a\\b']) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(true)
      expect(result.reasons).toContain('url')
    }
  })
})

describe('classifyGuestbookBody — v3 正常留言负向（宁漏不误伤）', () => {
  it('常见正常句子不 pending', () => {
    for (const body of [
      '我在杭州写代码，想聊聊微信头像设计', // 「微信头像」不算联系方式
      'vxlan 怎么配', // 短缩写必须独立成词
      '家里的路由器 vxlan 配置有点复杂',
      '最近在看《三体》',
      '周末去西湖走走',
      '这个配色的对比度可以再调一下',
      '请问微信怎么绑定手机号', // 渠道词后没有账号
      '我用的是 QQ 邮箱',
      '今天在 GitHub 上提交了代码',
      '手机自带的定位功能挺好用',
      '我周末想找份兼职，顺便看看微信群', // 单词「兼职/微信/群」不入表
      '空调坏了，约了师傅上门服务', // 「上门服务」刻意不入表
      '内部渠道消息说下周降温', // 「内部渠道」刻意不入表
    ]) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(false)
      expect(result.reasons).toEqual([])
    }
  })

  it('裸「代考」未入表：时代考验 / 古代考古 等正常表达不误伤', () => {
    for (const body of ['这是时代考验，不是一句口号', '最近读了本古代考古的书']) {
      expect(classifyGuestbookBody(body).pending).toBe(false)
    }
  })

  it('反斜杠路径与版本号里的点不误判为域名/联系方式', () => {
    for (const body of [
      '截图路径是 C:\\Users\\me\\Desktop\\screen.png',
      '把依赖升级到 v1.2.3 了',
      'a.b 两个变量不要写反',
    ]) {
      const result = classifyGuestbookBody(body)
      expect(result.pending).toBe(false)
      expect(result.reasons).toEqual([])
    }
  })
})
