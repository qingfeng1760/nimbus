/**
 * 天气：WMO 天气码 → 展示分组/中文描述，以及 Open-Meteo / BigDataCloud 请求封装。
 *
 * 隐私约束（方案 3.3 / 7）：坐标与城市查询内容**不写日志、不落库**；
 * 坐标先四舍五入到 2 位小数（约 1km）再请求 Open-Meteo（天气）与 BigDataCloud（地名反查）；
 * 内存缓存 10 分钟、最多 500 条。
 */

import { AppError } from './errors'

export type WeatherGroup = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog' | 'thunder'

export type WeatherDescriptor = { group: WeatherGroup; label: string }

/** WMO 4677 天气码（Open-Meteo weather_code）→ 分组 + 中文描述。 */
const WEATHER_CODES: Record<number, WeatherDescriptor> = {
  0: { group: 'clear', label: '晴' },
  1: { group: 'cloudy', label: '晴间多云' },
  2: { group: 'cloudy', label: '多云' },
  3: { group: 'cloudy', label: '阴' },
  45: { group: 'fog', label: '雾' },
  48: { group: 'fog', label: '冻雾' },
  51: { group: 'rain', label: '小毛毛雨' },
  53: { group: 'rain', label: '毛毛雨' },
  55: { group: 'rain', label: '大毛毛雨' },
  56: { group: 'rain', label: '冻毛毛雨' },
  57: { group: 'rain', label: '强冻毛毛雨' },
  61: { group: 'rain', label: '小雨' },
  63: { group: 'rain', label: '中雨' },
  65: { group: 'rain', label: '大雨' },
  66: { group: 'rain', label: '冻雨' },
  67: { group: 'rain', label: '强冻雨' },
  71: { group: 'snow', label: '小雪' },
  73: { group: 'snow', label: '中雪' },
  75: { group: 'snow', label: '大雪' },
  77: { group: 'snow', label: '雪粒' },
  80: { group: 'rain', label: '小阵雨' },
  81: { group: 'rain', label: '阵雨' },
  82: { group: 'rain', label: '强阵雨' },
  85: { group: 'snow', label: '小阵雪' },
  86: { group: 'snow', label: '强阵雪' },
  95: { group: 'thunder', label: '雷阵雨' },
  96: { group: 'thunder', label: '雷阵雨伴冰雹' },
  99: { group: 'thunder', label: '强雷阵雨伴冰雹' },
}

const UNKNOWN_WEATHER: WeatherDescriptor = { group: 'cloudy', label: '天气未知' }

/** 天气码映射；未知/非法码回退到中性组，不抛错（上游偶发返回新码时页面仍可用）。 */
export function weatherFromCode(code: number | null | undefined): WeatherDescriptor {
  if (code == null || !Number.isFinite(code)) return UNKNOWN_WEATHER
  return WEATHER_CODES[Math.trunc(code)] ?? UNKNOWN_WEATHER
}

/** 坐标四舍五入到 2 位小数（约 1km 精度）；同时把 -0 归一成 0。 */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

export type WeatherPlace = { name: string; admin1?: string; country?: string }

export type WeatherCurrent = {
  time: string
  temperature: number
  apparentTemperature: number
  humidity: number
  windSpeed: number
  weatherCode: number
  isDay: boolean
}

export type WeatherResult = {
  place: WeatherPlace
  current: WeatherCurrent
  fetchedAt: string
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** 测试注入点：只允许替换 fetch 与时钟，生产不传。 */
export type WeatherDeps = {
  fetchImpl?: FetchLike
  now?: () => number
  timeoutMs?: number
}

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search'
const REVERSE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client'
const CURRENT_FIELDS =
  'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day'
const DEFAULT_TIMEOUT_MS = 5_000
/** 地名反查是锦上添花，最多等 3 秒，超时回退「当前位置」，不拖慢天气主流程。 */
const REVERSE_TIMEOUT_MS = 3_000
const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX_ENTRIES = 500

type CacheEntry = { value: unknown; expiresAt: number }
const cache = new Map<string, CacheEntry>()

function cacheGet<T>(key: string, now: number): T | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= now) {
    cache.delete(key)
    return null
  }
  return entry.value as T
}

function cacheSet<T>(key: string, value: T, now: number): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Map 保持插入顺序，淘汰最旧的一条；不做定时清理，读取时惰性过期。
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS })
}

/** 仅测试使用。 */
export function resetWeatherCache(): void {
  cache.clear()
}

/** 仅测试使用。 */
export function weatherCacheSize(): number {
  return cache.size
}

function upstreamError(): AppError {
  // 不回显上游报文/堆栈，也不带坐标
  return new AppError('UPSTREAM_ERROR', 502, 'Weather service is temporarily unavailable')
}

async function fetchJson(url: string, deps: WeatherDeps, timeoutMsOverride?: number): Promise<unknown> {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init))
  const timeoutMs = timeoutMsOverride ?? deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
      cache: 'no-store',
    })
    if (!response.ok) throw upstreamError()
    return (await response.json()) as unknown
  } catch (error) {
    if (error instanceof AppError) throw error
    throw upstreamError()
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

/** 反查字段只接受字符串；去空白后为空或类型不对都视为缺失。 */
function optionalString(source: Record<string, unknown>, field: string): string | undefined {
  const value = source[field]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function requireString(source: Record<string, unknown>, field: string): string {
  const value = source[field]
  if (typeof value !== 'string' || value === '') throw upstreamError()
  return value
}

function requireNumber(source: Record<string, unknown>, field: string): number {
  const value = source[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) throw upstreamError()
  return value
}

/** Open-Meteo forecast 响应 → 契约里的 current 字段（单位 °C / % / m/s）。 */
function toCurrent(payload: unknown): WeatherCurrent {
  const root = asRecord(payload)
  const current = root ? asRecord(root.current) : null
  if (!current) throw upstreamError()
  return {
    time: requireString(current, 'time'),
    temperature: requireNumber(current, 'temperature_2m'),
    apparentTemperature: requireNumber(current, 'apparent_temperature'),
    humidity: requireNumber(current, 'relative_humidity_2m'),
    windSpeed: requireNumber(current, 'wind_speed_10m'),
    weatherCode: Math.trunc(requireNumber(current, 'weather_code')),
    isDay: requireNumber(current, 'is_day') === 1,
  }
}

function buildForecastUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: CURRENT_FIELDS,
    timezone: 'auto',
    wind_speed_unit: 'ms',
  })
  return `${FORECAST_URL}?${params.toString()}`
}

async function fetchCurrent(lat: number, lon: number, deps: WeatherDeps): Promise<WeatherCurrent> {
  return toCurrent(await fetchJson(buildForecastUrl(lat, lon), deps))
}

/**
 * BigDataCloud 反查地名：city（优先）→ locality → name；principalSubdivision → admin1；
 * countryName → country。失败/超时/缺字段一律返回 null，不抛错，不影响天气主流程。
 * 成功结果按 `reverse:${lat},${lon}`（两位小数）缓存 10 分钟；失败不缓存。
 * 坐标在函数入口先四舍五入，不把原始高精度坐标发给第三方。
 */
export async function reverseGeocode(
  lat: number,
  lon: number,
  deps: WeatherDeps = {},
): Promise<WeatherPlace | null> {
  const latitude = roundCoordinate(lat)
  const longitude = roundCoordinate(lon)
  const now = deps.now ? deps.now() : Date.now()
  const key = `reverse:${latitude.toFixed(2)},${longitude.toFixed(2)}`
  const cached = cacheGet<WeatherPlace>(key, now)
  if (cached) return cached

  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    localityLanguage: 'zh',
  })
  try {
    const payload = await fetchJson(
      `${REVERSE_URL}?${params.toString()}`,
      deps,
      deps.timeoutMs ?? REVERSE_TIMEOUT_MS,
    )
    const root = asRecord(payload)
    if (!root) return null
    const name =
      optionalString(root, 'city') ?? optionalString(root, 'locality') ?? optionalString(root, 'name')
    if (!name) return null
    const place: WeatherPlace = { name }
    const admin1 = optionalString(root, 'principalSubdivision')
    // city 与 admin1 相同时不重复输出（前端本来就是 name · admin1 组装）。
    if (admin1 && admin1 !== name) place.admin1 = admin1
    const country = optionalString(root, 'countryName')
    if (country) place.country = country
    cacheSet(key, place, now)
    return place
  } catch {
    // 失败不缓存：下次请求仍可重试；不打印坐标/地名/错误。
    return null
  }
}

/** 按坐标查询：并行查天气与反查地名；反查失败时 place 回退「当前位置」。 */
export async function getWeatherByCoordinates(
  lat: number,
  lon: number,
  deps: WeatherDeps = {},
): Promise<WeatherResult> {
  const latitude = roundCoordinate(lat)
  const longitude = roundCoordinate(lon)
  const now = deps.now ? deps.now() : Date.now()
  const key = `coord:${latitude},${longitude}`
  const cached = cacheGet<WeatherResult>(key, now)
  if (cached) {
    // 反查失败不缓存：若上次缓存的是回退占位，这次补查一次地名（成功结果由 reverse 缓存兜住）。
    if (cached.place.name !== '当前位置') return cached
    const place = await reverseGeocode(latitude, longitude, deps)
    return place ? { ...cached, place } : cached
  }
  // 天气与反查互不等待，避免串行等两次网络；两者拿到的是同一对两位小数坐标。
  const [current, place] = await Promise.all([
    fetchCurrent(latitude, longitude, deps),
    reverseGeocode(latitude, longitude, deps),
  ])
  const result: WeatherResult = {
    place: place ?? { name: '当前位置' },
    current,
    fetchedAt: new Date(now).toISOString(),
  }
  cacheSet(key, result, now)
  return result
}

type GeocodeHit = { name: string; latitude: number; longitude: number; admin1?: string; country?: string }

function firstGeocodeHit(payload: unknown): GeocodeHit | null {
  const root = asRecord(payload)
  if (!root) return null
  const results = root.results
  if (!Array.isArray(results) || results.length === 0) return null
  const first = asRecord(results[0])
  if (!first) return null
  const latitude = first.latitude
  const longitude = first.longitude
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) return null
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) return null
  const name = typeof first.name === 'string' ? first.name : ''
  if (name === '') return null
  const hit: GeocodeHit = { name, latitude, longitude }
  if (typeof first.admin1 === 'string' && first.admin1 !== '') hit.admin1 = first.admin1
  if (typeof first.country === 'string' && first.country !== '') hit.country = first.country
  return hit
}

function buildGeocodeUrl(city: string): string {
  const params = new URLSearchParams({ name: city, count: '1', language: 'zh', format: 'json' })
  return `${GEOCODING_URL}?${params.toString()}`
}

/** 按城市名查询：先 geocoding（中文名），再用命中坐标查当前天气。 */
export async function getWeatherByCity(city: string, deps: WeatherDeps = {}): Promise<WeatherResult> {
  const name = city.trim()
  const now = deps.now ? deps.now() : Date.now()
  const key = `city:${name.toLowerCase()}`
  const cached = cacheGet<WeatherResult>(key, now)
  if (cached) return cached
  const hit = firstGeocodeHit(await fetchJson(buildGeocodeUrl(name), deps))
  if (!hit) {
    throw new AppError('NOT_FOUND', 404, 'City not found')
  }
  const latitude = roundCoordinate(hit.latitude)
  const longitude = roundCoordinate(hit.longitude)
  const current = await fetchCurrent(latitude, longitude, deps)
  const place: WeatherPlace = { name: hit.name }
  if (hit.admin1) place.admin1 = hit.admin1
  if (hit.country) place.country = hit.country
  const result: WeatherResult = { place, current, fetchedAt: new Date(now).toISOString() }
  cacheSet(key, result, now)
  return result
}
