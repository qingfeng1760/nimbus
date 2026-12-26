import { beforeEach, describe, expect, it } from 'vitest'
import { AppError } from '@/lib/errors'
import {
  getWeatherByCity,
  getWeatherByCoordinates,
  reverseGeocode,
  resetWeatherCache,
  roundCoordinate,
  weatherCacheSize,
  weatherFromCode,
  type WeatherDeps,
  type WeatherPlace,
} from '@/lib/weather'

const FORECAST_PAYLOAD = {
  latitude: 30.27,
  longitude: 120.16,
  timezone: 'Asia/Shanghai',
  current: {
    time: '2026-12-25T12:00',
    interval: 900,
    temperature_2m: 8.2,
    relative_humidity_2m: 66,
    apparent_temperature: 6.1,
    weather_code: 3,
    wind_speed_10m: 2.4,
    is_day: 1,
  },
}

const GEOCODE_PAYLOAD = {
  results: [
    { name: '杭州', latitude: 30.2741, longitude: 120.1551, country: '中国', admin1: '浙江省' },
  ],
}

const REVERSE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client'
const REVERSE_PAYLOAD = {
  city: '杭州市',
  principalSubdivision: '浙江省',
  countryName: '中国',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** 记录每次请求 URL 的假 fetch，按 URL 分派 geocoding / forecast / BigDataCloud 反查。 */
function fakeFetch(
  options: {
    geocode?: unknown
    forecast?: unknown
    reverse?: unknown
    status?: number
    reverseStatus?: number
    fail?: boolean
    forecastFail?: boolean
    reverseFail?: boolean
  } = {},
) {
  const urls: string[] = []
  const impl = async (input: string): Promise<Response> => {
    urls.push(input)
    if (options.fail) throw new Error('socket hang up')
    if (input.startsWith(REVERSE_URL)) {
      if (options.reverseFail) throw new Error('reverse down')
      return jsonResponse(
        options.reverse !== undefined ? options.reverse : REVERSE_PAYLOAD,
        options.reverseStatus ?? options.status ?? 200,
      )
    }
    if (options.forecastFail && input.startsWith('https://api.open-meteo.com/v1/forecast')) {
      throw new Error('forecast down')
    }
    if (input.startsWith('https://geocoding-api.open-meteo.com')) {
      return jsonResponse(options.geocode ?? GEOCODE_PAYLOAD, options.status ?? 200)
    }
    return jsonResponse(options.forecast ?? FORECAST_PAYLOAD, options.status ?? 200)
  }
  return { impl, urls }
}

describe('weatherFromCode（WMO → 分组 + 中文描述）', () => {
  it('晴 / 多云 / 阴', () => {
    expect(weatherFromCode(0)).toEqual({ group: 'clear', label: '晴' })
    expect(weatherFromCode(1)).toEqual({ group: 'cloudy', label: '晴间多云' })
    expect(weatherFromCode(2)).toEqual({ group: 'cloudy', label: '多云' })
    expect(weatherFromCode(3)).toEqual({ group: 'cloudy', label: '阴' })
  })

  it('雾 / 雨 / 雪 / 雷雨各自成组', () => {
    expect(weatherFromCode(45).group).toBe('fog')
    expect(weatherFromCode(48).group).toBe('fog')
    for (const code of [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]) {
      expect(weatherFromCode(code).group).toBe('rain')
    }
    for (const code of [71, 73, 75, 77, 85, 86]) {
      expect(weatherFromCode(code).group).toBe('snow')
    }
    for (const code of [95, 96, 99]) {
      expect(weatherFromCode(code).group).toBe('thunder')
    }
  })

  it('未知码与空值回退到中性组且不抛错', () => {
    expect(weatherFromCode(123)).toEqual({ group: 'cloudy', label: '天气未知' })
    expect(weatherFromCode(null)).toEqual({ group: 'cloudy', label: '天气未知' })
    expect(weatherFromCode(undefined)).toEqual({ group: 'cloudy', label: '天气未知' })
    expect(weatherFromCode(Number.NaN)).toEqual({ group: 'cloudy', label: '天气未知' })
  })
})

describe('roundCoordinate（四舍五入到 2 位）', () => {
  it('保留 2 位小数', () => {
    expect(roundCoordinate(30.2741)).toBe(30.27)
    expect(roundCoordinate(120.1551)).toBe(120.16)
    expect(roundCoordinate(30)).toBe(30)
  })

  it('负数与 -0 归一', () => {
    expect(roundCoordinate(-33.8688)).toBe(-33.87)
    expect(Object.is(roundCoordinate(-0.001), 0)).toBe(true)
  })
})

describe('reverseGeocode（BigDataCloud 地名反查）', () => {
  beforeEach(() => resetWeatherCache())

  it('成功：city / principalSubdivision / countryName，坐标先四舍五入且带 localityLanguage=zh', async () => {
    const { impl, urls } = fakeFetch()
    const place = await reverseGeocode(30.2741, 120.1551, { fetchImpl: impl })
    expect(place).toEqual({ name: '杭州市', admin1: '浙江省', country: '中国' })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain(REVERSE_URL)
    const url = new URL(urls[0] as string)
    expect(url.searchParams.get('latitude')).toBe('30.27')
    expect(url.searchParams.get('longitude')).toBe('120.16')
    expect(url.searchParams.get('localityLanguage')).toBe('zh')
  })

  it('字段优先级 city → locality → name，缺失字段不输出', async () => {
    const { impl: localityImpl } = fakeFetch({
      reverse: { city: '   ', locality: ' 西湖区 ', name: '忽略', principalSubdivision: ' ' },
    })
    expect(await reverseGeocode(31.23, 121.47, { fetchImpl: localityImpl })).toEqual({ name: '西湖区' })

    const { impl: nameImpl } = fakeFetch({ reverse: { name: ' 厦门 ' } })
    expect(await reverseGeocode(24.48, 118.08, { fetchImpl: nameImpl })).toEqual({ name: '厦门' })
  })

  it('只接受字符串：非字符串字段跳过，继续取后面的可用字段', async () => {
    const { impl } = fakeFetch({
      reverse: { city: 42, locality: ' 西湖区 ', principalSubdivision: 99, countryName: ['中国'] },
    })
    expect(await reverseGeocode(31.2, 121.4, { fetchImpl: impl })).toEqual({ name: '西湖区' })
  })

  it('trim 后 city 与 admin1 相同则不重复输出 admin1', async () => {
    const { impl } = fakeFetch({
      reverse: {
        city: ' 杭州市 ',
        locality: '上城区',
        principalSubdivision: ' 杭州市 ',
        countryName: ' 中国 ',
      },
    })
    expect(await reverseGeocode(30.2741, 120.1551, { fetchImpl: impl })).toEqual({
      name: '杭州市',
      country: '中国',
    })
  })

  it('空结果、缺 name、HTTP 非 200、网络异常、非 JSON 一律返回 null 不抛错', async () => {
    const cases: Array<() => Promise<WeatherPlace | null>> = [
      () => reverseGeocode(30.27, 120.16, { fetchImpl: fakeFetch({ reverse: {} }).impl }),
      () => reverseGeocode(30.27, 120.16, { fetchImpl: fakeFetch({ reverse: null }).impl }),
      () =>
        reverseGeocode(30.27, 120.16, {
          fetchImpl: fakeFetch({ reverse: { principalSubdivision: '浙江省', countryName: '中国' } }).impl,
        }),
      () => reverseGeocode(30.27, 120.16, { fetchImpl: fakeFetch({ reverseStatus: 503 }).impl }),
      () => reverseGeocode(30.27, 120.16, { fetchImpl: fakeFetch({ reverseFail: true }).impl }),
      () =>
        reverseGeocode(30.27, 120.16, {
          fetchImpl: async () => new Response('{not json', { status: 200 }),
        }),
    ]
    for (const run of cases) {
      await expect(run()).resolves.toBeNull()
    }
  })

  it('超时返回 null 不抛错（deps.timeoutMs 可注入更短超时）', async () => {
    const impl: NonNullable<WeatherDeps['fetchImpl']> = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('timeout', 'TimeoutError')),
          { once: true },
        )
      })
    await expect(reverseGeocode(30.27, 120.16, { fetchImpl: impl, timeoutMs: 10 })).resolves.toBeNull()
  })

  it('成功结果按两位小数坐标缓存 10 分钟，过期后重新反查', async () => {
    let now = 1_700_000_000_000
    const { impl, urls } = fakeFetch()
    const deps: WeatherDeps = { fetchImpl: impl, now: () => now }
    await reverseGeocode(30.27, 120.16, deps)
    await reverseGeocode(30.2741, 120.1551, deps) // 四舍五入后同一个缓存键
    expect(urls).toHaveLength(1)
    now += 5 * 60_000
    await reverseGeocode(30.27, 120.16, deps)
    expect(urls).toHaveLength(1)
    now += 5 * 60_000 + 1
    await reverseGeocode(30.27, 120.16, deps)
    expect(urls).toHaveLength(2)
  })

  it('失败不缓存：下一次请求可以重试成功', async () => {
    let attempts = 0
    const impl: NonNullable<WeatherDeps['fetchImpl']> = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('temporary outage')
      return jsonResponse(REVERSE_PAYLOAD)
    }
    await expect(reverseGeocode(30.27, 120.16, { fetchImpl: impl })).resolves.toBeNull()
    await expect(reverseGeocode(30.27, 120.16, { fetchImpl: impl })).resolves.toEqual({
      name: '杭州市',
      admin1: '浙江省',
      country: '中国',
    })
    expect(attempts).toBe(2)
  })
})

describe('getWeatherByCity / getWeatherByCoordinates', () => {
  beforeEach(() => resetWeatherCache())

  it('城市查询返回契约字段，并用四舍五入后的坐标去查天气', async () => {
    const { impl, urls } = fakeFetch()
    const result = await getWeatherByCity('杭州', { fetchImpl: impl, now: () => 1_700_000_000_000 })

    expect(result.place).toEqual({ name: '杭州', admin1: '浙江省', country: '中国' })
    expect(result.current).toEqual({
      time: '2026-12-25T12:00',
      temperature: 8.2,
      apparentTemperature: 6.1,
      humidity: 66,
      windSpeed: 2.4,
      weatherCode: 3,
      isDay: true,
    })
    expect(result.fetchedAt).toBe(new Date(1_700_000_000_000).toISOString())
    expect(urls[1]).toContain('latitude=30.27')
    expect(urls[1]).toContain('longitude=120.16')
    expect(urls[1]).toContain('wind_speed_unit=ms')
    expect(urls[1]).toContain('timezone=auto')
  })

  it('10 分钟内命中缓存，不再请求上游', async () => {
    const { impl, urls } = fakeFetch()
    let now = 1_700_000_000_000
    const deps: WeatherDeps = { fetchImpl: impl, now: () => now }
    await getWeatherByCity('杭州', deps)
    expect(urls).toHaveLength(2)
    now += 5 * 60_000
    await getWeatherByCity('杭州', deps)
    expect(urls).toHaveLength(2)
  })

  it('缓存过期后重新请求', async () => {
    const { impl, urls } = fakeFetch()
    let now = 1_700_000_000_000
    const deps: WeatherDeps = { fetchImpl: impl, now: () => now }
    await getWeatherByCity('杭州', deps)
    now += 10 * 60_000 + 1
    await getWeatherByCity('杭州', deps)
    expect(urls).toHaveLength(4)
  })

  it('坐标查询并行查天气与地名反查，命中缓存后不再请求上游', async () => {
    const { impl, urls } = fakeFetch()
    const deps: WeatherDeps = { fetchImpl: impl, now: () => 1_700_000_000_000 }
    const first = await getWeatherByCoordinates(30.2741, 120.1551, deps)
    const second = await getWeatherByCoordinates(30.2749, 120.1554, deps) // 四舍五入后同样的 2 位精度
    expect(urls).toHaveLength(2) // forecast + 反查各一次；第二次命中 coord 缓存
    expect(first.place).toEqual({ name: '杭州市', admin1: '浙江省', country: '中国' })
    expect(second).toEqual(first)
  })

  it('天气与反查并行发起，传给两者的都是同一对两位小数坐标', async () => {
    const urls: string[] = []
    const gates: Array<() => void> = []
    const impl: NonNullable<WeatherDeps['fetchImpl']> = (input) => {
      urls.push(input)
      return new Promise<Response>((resolve) => {
        gates.push(() =>
          resolve(input.startsWith(REVERSE_URL) ? jsonResponse(REVERSE_PAYLOAD) : jsonResponse(FORECAST_PAYLOAD)),
        )
      })
    }
    const pending = getWeatherByCoordinates(30.2741, 120.1551, {
      fetchImpl: impl,
      now: () => 1_700_000_000_000,
    })
    // 还没等任何一个响应，天气与反查两个请求就已同时发出（不是串行等待）。
    expect(urls).toHaveLength(2)
    for (const release of gates) release()
    const result = await pending

    const forecastUrl = urls.find((url) => url.includes('api.open-meteo.com/v1/forecast')) ?? ''
    const reverseUrl = urls.find((url) => url.startsWith(REVERSE_URL)) ?? ''
    expect(forecastUrl).toContain('latitude=30.27')
    expect(forecastUrl).toContain('longitude=120.16')
    expect(reverseUrl).toContain('latitude=30.27')
    expect(reverseUrl).toContain('longitude=120.16')
    expect(reverseUrl).not.toContain('30.2741')
    expect(result.place.name).toBe('杭州市')
  })

  it('反查失败时天气仍返回，place 回退「当前位置」', async () => {
    const { impl } = fakeFetch({ reverseFail: true })
    const result = await getWeatherByCoordinates(30.2741, 120.1551, {
      fetchImpl: impl,
      now: () => 1_700_000_000_000,
    })
    expect(result.place).toEqual({ name: '当前位置' })
    expect(result.current.temperature).toBe(8.2)
    expect(result.current.weatherCode).toBe(3)
  })

  it('反查失败不缓存：后续坐标请求补查地名成功，且不重复请求天气', async () => {
    let reverseAttempts = 0
    const urls: string[] = []
    const impl: NonNullable<WeatherDeps['fetchImpl']> = async (input) => {
      urls.push(input)
      if (input.startsWith(REVERSE_URL)) {
        reverseAttempts += 1
        if (reverseAttempts === 1) throw new Error('reverse down')
        return jsonResponse(REVERSE_PAYLOAD)
      }
      return jsonResponse(FORECAST_PAYLOAD)
    }
    const deps: WeatherDeps = { fetchImpl: impl, now: () => 1_700_000_000_000 }
    const first = await getWeatherByCoordinates(30.2741, 120.1551, deps)
    expect(first.place.name).toBe('当前位置')
    const second = await getWeatherByCoordinates(30.2749, 120.1554, deps) // 同一个 coord 缓存键
    expect(second.place).toEqual({ name: '杭州市', admin1: '浙江省', country: '中国' })
    expect(second.current).toEqual(first.current)
    expect(reverseAttempts).toBe(2)
    expect(urls.filter((url) => url.includes('api.open-meteo.com/v1/forecast'))).toHaveLength(1)
  })

  it('反查超时时天气仍返回，place 回退「当前位置」', async () => {
    const urls: string[] = []
    const impl: NonNullable<WeatherDeps['fetchImpl']> = (input, init) => {
      urls.push(input)
      if (input.startsWith(REVERSE_URL)) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('timeout', 'TimeoutError')),
            { once: true },
          )
        })
      }
      return Promise.resolve(jsonResponse(FORECAST_PAYLOAD))
    }
    const result = await getWeatherByCoordinates(30.2741, 120.1551, {
      fetchImpl: impl,
      timeoutMs: 10,
      now: () => 1_700_000_000_000,
    })
    expect(urls).toHaveLength(2)
    expect(result.place).toEqual({ name: '当前位置' })
    expect(result.current.temperature).toBe(8.2)
  })

  it('缓存最多 500 条', async () => {
    const { impl } = fakeFetch()
    const deps: WeatherDeps = { fetchImpl: impl, now: () => 1_700_000_000_000 }
    for (let i = 0; i < 501; i += 1) {
      await getWeatherByCoordinates(10 + i / 100, 20, deps)
    }
    expect(weatherCacheSize()).toBe(500)
  })

  it('城市查不到 → 404 NOT_FOUND', async () => {
    const { impl } = fakeFetch({ geocode: { results: [] } })
    await expect(getWeatherByCity('不存在的城市', { fetchImpl: impl })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    })
  })

  it('上游非 200 / 网络异常 / 字段缺失统一 → 502 UPSTREAM_ERROR', async () => {
    const cases: Array<() => Promise<unknown>> = [
      () => getWeatherByCity('杭州', { fetchImpl: fakeFetch({ status: 503 }).impl }),
      () => getWeatherByCity('杭州', { fetchImpl: fakeFetch({ fail: true }).impl }),
      () => getWeatherByCity('杭州', { fetchImpl: fakeFetch({ forecast: { current: {} } }).impl }),
    ]
    for (const run of cases) {
      const error = await run().catch((thrown: unknown) => thrown)
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('UPSTREAM_ERROR')
      expect((error as AppError).status).toBe(502)
    }
  })
})
