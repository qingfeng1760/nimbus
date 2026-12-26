import { describe, expect, it } from 'vitest'
import {
  LOCAL_SITE_ORIGIN,
  PRODUCTION_SITE_ORIGIN,
  resolveSiteOrigin,
} from '@/lib/site-url'

describe('resolveSiteOrigin', () => {
  it('开发环境未配置时使用本机地址', () => {
    expect(resolveSiteOrigin(undefined, 'development')).toBe(LOCAL_SITE_ORIGIN)
  })

  it('开发环境保留配置的源，并规范化路径和尾斜杠', () => {
    expect(resolveSiteOrigin('https://nimbus.icu/some/path/?q=1', 'development')).toBe(
      'https://nimbus.icu',
    )
    expect(resolveSiteOrigin('http://127.0.0.1:3000/', 'development')).toBe(
      'http://127.0.0.1:3000',
    )
  })

  it('生产环境缺省时使用正式域名', () => {
    expect(resolveSiteOrigin(undefined, 'production')).toBe(PRODUCTION_SITE_ORIGIN)
  })

  it('生产环境拒绝 localhost / 127.0.0.1，避免把开发地址固化进构建产物', () => {
    expect(resolveSiteOrigin('http://localhost:3000', 'production')).toBe(PRODUCTION_SITE_ORIGIN)
    expect(resolveSiteOrigin('http://127.0.0.1:3100', 'production')).toBe(PRODUCTION_SITE_ORIGIN)
  })

  it('生产环境允许正式域名和显式指定的非本机域名', () => {
    expect(resolveSiteOrigin('https://nimbus.icu', 'production')).toBe('https://nimbus.icu')
    expect(resolveSiteOrigin('https://staging.example.com/path', 'production')).toBe(
      'https://staging.example.com',
    )
  })

  it('非法配置回退：开发到本机，生产到正式域名', () => {
    expect(resolveSiteOrigin('not a url', 'development')).toBe(LOCAL_SITE_ORIGIN)
    expect(resolveSiteOrigin('ftp://nimbus.icu', 'production')).toBe(PRODUCTION_SITE_ORIGIN)
  })
})
