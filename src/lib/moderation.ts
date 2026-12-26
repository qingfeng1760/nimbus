/**
 * 留言文本的最小中文风控：URL/域名、手机号/联系方式、引流广告词。
 * 目标：宁可漏判少、也不要误伤普通词（例如「微信头像」不算联系方式）。
 * 纯函数，无 IO、无依赖，便于单测。
 */

export type ModerationResult = { pending: boolean; reasons: string[] }

/** 显式链接：http(s):// 或 www. 开头。 */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s]+/i

/**
 * 裸域名（含常见可注册后缀）。用前后不接字母数字的边界，避免把 `v1.2`、`a@b.com` 之类误判；
 * 邮箱里的域名也会命中，但留言里贴邮箱同样属于联系方式，符合预期。
 */
const BARE_DOMAIN_RE =
  /(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|cn|net|org|top|xyz|io|me|cc|vip|info|shop|site|link|club|live|icu|app|dev|im|tv|biz|hk|tw|jp|ru)(?![\w-])/i

/** 中国大陆手机号（可带 +86 / 86 前缀与分隔符）。 */
const MOBILE_RE = /(?:\+?86[\s-]?)?(?<!\d)1[3-9]\d{9}(?!\d)/

/**
 * 联系方式组合：必须出现「渠道词 + 至少 4 位账号」，因此「微信头像」「QQ 空间」不会命中。
 * 短英文缩写（vx / wx / tg）额外要求独立成词，避免碰上 vxlan 之类的普通单词。
 */
const CONTACT_RE =
  /(?:微信|薇信|威信|v信|weixin|wechat|qq|扣扣|telegram|whatsapp|钉钉|飞书)\s*(?:号|群)?\s*[:：=\-—\\]?\s*[a-z0-9_@][a-z0-9_@.\-]{3,}|(?<![a-z])(?:vx|wx|tg)(?![a-z])\s*(?:号|群)?\s*[:：=\-—\\]?\s*[a-z0-9_@][a-z0-9_@.\-]{3,}|扫码加(?:微信|好友)/i

/** 明确的广告/引流/违法词（单词即可判定）。 */
const STRONG_WORDS: readonly string[] = [
  '刷单',
  '刷信誉',
  '刷好评',
  '兼职日结',
  '日赚',
  '躺赚',
  '网赚',
  '引流',
  '代刷',
  '带单',
  '稳赚',
  '包过',
  '贷款',
  '放款',
  '秒批',
  '无抵押',
  '套现',
  '跑分',
  '博彩',
  '菠菜',
  '时时彩',
  '私彩',
  '百家乐',
  '赌场',
  '下注',
  '裸聊',
  '约炮',
  '楼凤',
  '洗钱',
  '代开发票',
  '出售发票',
  '增值税发票',
  '加微信',
  '加我微信',
  '微信号',
  '加vx',
  '加v信',
  // 引流/兼职：与已有强词组合的短语也保留，宁漏不误伤。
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
  // 其他违法/灰产短语（避免“时代考验/古代考古”这类误伤，不单独放“代考”）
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
  // 联系方式短语（单独“加我”不加）
  '私信我',
  '加我v',
  '加我vx',
  '加我wx',
  '加我qq',
]

function strongWordHits(text: string): string[] {
  const lower = text.toLowerCase()
  return STRONG_WORDS.filter((word) => lower.includes(word.toLowerCase()))
}

/**
 * 统一换行、去掉控制字符与零宽字符、压缩空白：入库前先做，保证长度判定与展示一致。
 * 保留 \n 与 \t（后者随后压成空格），其余 C0 控制符与 DEL 一律丢弃。
 */
export function normalizeGuestbookBody(input: string): string {
  let stripped = ''
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 0x0a || code === 0x09) {
      stripped += ch
      continue
    }
    if (code < 0x20 || code === 0x7f) continue
    // 零宽空格 / ZWNJ / ZWJ / BOM：常用于绕过关键词匹配
    if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0xfeff) continue
    stripped += ch
  }
  return stripped
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 风险分类：命中任一强特征即视为需要人工审核。 */
export function classifyGuestbookBody(body: string): ModerationResult {
  const text = normalizeGuestbookBody(body)
  const reasons: string[] = []
  if (URL_RE.test(text)) reasons.push('url')
  else if (BARE_DOMAIN_RE.test(text)) reasons.push('domain')
  if (MOBILE_RE.test(text)) reasons.push('phone')
  if (CONTACT_RE.test(text)) reasons.push('contact')
  const words = strongWordHits(text)
  if (words.length > 0) reasons.push('solicitation')
  return { pending: reasons.length > 0, reasons }
}
