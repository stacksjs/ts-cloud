import { describe, expect, it } from 'bun:test'
import { S3Client } from '../src/aws/s3'

/** A client whose requests are answered by `answer`, with the request bodies it sent. */
function stubbed(answer: (call: number) => unknown): { client: S3Client; bodies: string[] } {
  const client = new S3Client('us-east-1')
  const bodies: string[] = []
  // @ts-expect-error — reach into the private AWSClient to stub its calls
  client.client.request = async (options: { body: string }) => {
    bodies.push(options.body)
    return answer(bodies.length)
  }
  return { client, bodies }
}

describe('S3Client.deleteObjects', () => {
  it('throws for the keys S3 refused inside a 200 answer', async () => {
    // One refusal is parsed as an object, several as a list.
    const one = stubbed(() => ({ Error: { Key: 'a.txt', Code: 'AccessDenied', Message: 'Access Denied' } }))
    await expect(one.client.deleteObjects('bucket', ['a.txt', 'b.txt'])).rejects.toMatchObject({
      message: 'S3 did not delete 1 of 2 object(s) in bucket: a.txt (AccessDenied)',
      code: 'AccessDenied',
      errors: [{ key: 'a.txt', code: 'AccessDenied', message: 'Access Denied' }],
    })

    const several = stubbed(() => ({ Error: [{ Key: 'a', Code: 'InternalError' }, { Key: 'b', Code: 'AccessDenied' }] }))
    await expect(several.client.deleteObjects('bucket', ['a', 'b'])).rejects.toThrow('a (InternalError), b (AccessDenied)')
  })

  it('sends any number of keys, 1,000 at a time, and tries every batch', async () => {
    const { client, bodies } = stubbed((call) => (call === 1 ? { Error: { Key: 'k0', Code: 'InternalError' } } : ''))
    await expect(client.deleteObjects('bucket', Array.from({ length: 2500 }, (_, i) => `k${i}`))).rejects.toThrow('1 of 2500')
    expect(bodies.map((body) => body.match(/<Key>/g)!.length)).toEqual([1000, 1000, 500])
  })

  it('succeeds on an empty answer, and asks nothing for no keys', async () => {
    const { client, bodies } = stubbed(() => '')
    await client.deleteObjects('bucket', ['a'])
    await client.deleteObjects('bucket', [])
    expect(bodies).toHaveLength(1)
  })
})
