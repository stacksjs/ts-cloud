import { describe, expect, it } from 'bun:test'
import { AnalyticsEngineApiError, AnalyticsEngineProvider, sqlDateTime, sqlIdentifier, sqlString } from './provider'

const ACCOUNT = 'acc123'
const URL_ = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/analytics_engine/sql`

function provider(answer: (sql: string) => Response) {
  const calls: Array<{ url: string, init: RequestInit }> = []
  const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url, init })
    return answer(String(init.body))
  }
  return { ae: new AnalyticsEngineProvider({ apiToken: 'tok', accountId: ACCOUNT, fetch }), calls }
}

describe('AnalyticsEngineProvider', () => {
  it('refuses to start without a token or account', () => {
    expect(() => new AnalyticsEngineProvider({ apiToken: '', accountId: ACCOUNT })).toThrow('API token')
    expect(() => new AnalyticsEngineProvider({ apiToken: 'tok', accountId: '' })).toThrow('account id')
  })

  it('posts the query text with the token and parses the rows', async () => {
    const { ae, calls } = provider(() => Response.json({
      meta: [{ name: 'key', type: 'String' }, { name: 'n', type: 'UInt64' }, { name: 'bytes', type: 'Float64' }],
      data: [{ key: 'a', n: '12', bytes: 1024.5 }, { key: 'b', n: 3, bytes: '7' }],
      rows: 2,
    }))

    const result = await ae.query<{ key: string, n: number, bytes: number }>('SELECT index1 AS key, SUM(_sample_interval) AS n FROM tiles GROUP BY key')

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(URL_)
    expect(calls[0]!.init.method).toBe('POST')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(calls[0]!.init.body).toBe('SELECT index1 AS key, SUM(_sample_interval) AS n FROM tiles GROUP BY key')
    // 64-bit integers can arrive as strings; numeric columns are numbers either way.
    expect(result.rows).toEqual([{ key: 'a', n: 12, bytes: 1024.5 }, { key: 'b', n: 3, bytes: 7 }])
    expect(result.meta.map(column => column.name)).toEqual(['key', 'n', 'bytes'])
  })

  it('leaves string columns alone, even when they look like numbers', async () => {
    const { ae } = provider(() => Response.json({ meta: [{ name: 'status', type: 'String' }], data: [{ status: '200' }] }))
    expect((await ae.query('SELECT blob3 AS status FROM tiles')).rows).toEqual([{ status: '200' }])
  })

  it('answers an empty result with no rows', async () => {
    const { ae } = provider(() => Response.json({ meta: [{ name: 'n', type: 'UInt64' }], data: [], rows: 0 }))
    expect((await ae.query('SELECT 1')).rows).toEqual([])
  })

  it('reports a refused token with the permission it needs', async () => {
    const { ae } = provider(() => new Response('Authorization error', { status: 403, headers: { 'content-type': 'text/plain' } }))
    const error = await ae.query('SHOW TABLES').catch(e => e)
    expect(error).toBeInstanceOf(AnalyticsEngineApiError)
    expect(error.status).toBe(403)
    expect(error.message).toContain('Account Analytics: Read')
    expect(error.message).toContain('Authorization error')
  })

  it('reports Cloudflare\'s error envelope', async () => {
    const { ae } = provider(() => Response.json({ success: false, errors: [{ code: 7003, message: 'Could not route' }] }, { status: 404 }))
    await expect(ae.query('SELECT 1')).rejects.toThrow('7003: Could not route')
  })

  it('reports a body that is not JSON', async () => {
    const { ae } = provider(() => new Response('a\tb\n', { status: 200 }))
    await expect(ae.query('SELECT 1')).rejects.toThrow('non-JSON')
  })

  it('refuses empty queries and formats it cannot parse', async () => {
    const { ae, calls } = provider(() => Response.json({ meta: [], data: [] }))
    await expect(ae.query('  ')).rejects.toThrow('empty')
    await expect(ae.query('SELECT 1 FORMAT TabSeparated')).rejects.toThrow('FORMAT TabSeparated')
    await expect(ae.query('SELECT 1 FORMAT JSONEachRow;')).rejects.toThrow('FORMAT JSONEachRow')
    expect(calls).toHaveLength(0)
    await ae.query('SELECT 1 FORMAT JSON')
    expect(calls).toHaveLength(1)
  })
})

describe('query helpers', () => {
  it('accepts plain identifiers only', () => {
    expect(sqlIdentifier('mapshq_tile_usage')).toBe('mapshq_tile_usage')
    expect(() => sqlIdentifier('tiles; DROP')).toThrow('plain identifier')
    expect(() => sqlIdentifier('1tiles')).toThrow('plain identifier')
    expect(() => sqlIdentifier('')).toThrow('plain identifier')
  })

  it('quotes string literals', () => {
    expect(sqlString('abc')).toBe('\'abc\'')
    expect(sqlString('it\'s')).toBe('\'it\\\'s\'')
    expect(sqlString('a\\b')).toBe('\'a\\\\b\'')
  })

  it('writes a time as a UTC toDateTime literal', () => {
    expect(sqlDateTime(new Date('2026-12-07T10:05:09.123Z'))).toBe('toDateTime(\'2026-12-07 10:05:09\')')
    expect(() => sqlDateTime(new Date('nope'))).toThrow('Invalid date')
  })
})
