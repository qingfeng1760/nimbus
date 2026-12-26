const dateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })

export function formatDate(date: Date): string {
  return dateFormatter.format(date)
}
