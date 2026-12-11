import { Readable } from 'node:stream';
import {
  assertNotRedirect,
  collectCapped,
  isBlockedIp,
  resolveSafeOutbound,
  SsrfError,
} from './ssrf-guard';

/**
 * The SSRF guard had no tests at all, which is how the DNS-rebinding window and
 * the post-buffer size check survived review. These cover the decisions that
 * matter: which addresses are reachable, that the validated address is the one
 * pinned, that the body is capped while it streams, and that redirects are
 * refused.
 */

describe('isBlockedIp', () => {
  it.each([
    ['0.0.0.0', 'this-network'],
    ['10.1.2.3', 'RFC1918 /8'],
    ['172.16.5.4', 'RFC1918 /12'],
    ['172.31.255.254', 'RFC1918 /12 upper bound'],
    ['192.168.1.1', 'RFC1918 /16'],
    ['127.0.0.1', 'loopback'],
    ['169.254.169.254', 'cloud metadata'],
    ['100.64.0.1', 'CGNAT'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'reserved'],
  ])('blocks %s (%s)', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '203.0.114.1', '172.32.0.1'])('allows public %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });

  it.each([
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['fc00::1', 'unique-local'],
    ['fd12:3456::1', 'unique-local'],
    ['fe80::1', 'link-local'],
    ['::ffff:127.0.0.1', 'v4-mapped loopback'],
    ['::ffff:10.0.0.1', 'v4-mapped private'],
  ])('blocks %s (%s)', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it('allows a public IPv6 address', () => {
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('treats a non-IP string as blocked', () => {
    expect(isBlockedIp('example.com')).toBe(true);
  });
});

describe('resolveSafeOutbound', () => {
  const resolverReturning = (addresses: Array<{ address: string; family?: number }>) => {
    const calls: string[] = [];
    const resolver = async (host: string) => {
      calls.push(host);
      return addresses;
    };
    return { resolver, calls };
  };

  it('pins the validated public address', async () => {
    const { resolver } = resolverReturning([{ address: '93.184.216.34', family: 4 }]);
    const target = await resolveSafeOutbound('https://example.com/feed', { resolver });

    expect(target.address).toBe('93.184.216.34');
    expect(target.family).toBe(4);
    expect(target.url.hostname).toBe('example.com');
  });

  it('resolves exactly once — the pin is what stops a second lookup', async () => {
    const { resolver, calls } = resolverReturning([{ address: '93.184.216.34', family: 4 }]);
    await resolveSafeOutbound('https://example.com/feed', { resolver });
    expect(calls).toEqual(['example.com']);
  });

  it('rejects a host that resolves to a private address', async () => {
    const { resolver } = resolverReturning([{ address: '127.0.0.1', family: 4 }]);
    await expect(resolveSafeOutbound('https://internal.example/feed', { resolver })).rejects.toBeInstanceOf(SsrfError);
  });

  it('rejects a host that answers with any blocked address, even alongside a public one', async () => {
    // The rebinding shape: a public answer and a private one in the same reply.
    const { resolver } = resolverReturning([
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    await expect(resolveSafeOutbound('https://rebind.example/feed', { resolver })).rejects.toThrow(
      /destination address is not allowed/,
    );
  });

  it('rejects an empty resolution', async () => {
    const { resolver } = resolverReturning([]);
    await expect(resolveSafeOutbound('https://empty.example/feed', { resolver })).rejects.toThrow(
      /could not resolve/,
    );
  });

  it('rejects when resolution fails', async () => {
    const resolver = async () => {
      throw new Error('ENOTFOUND');
    };
    await expect(resolveSafeOutbound('https://nope.example/feed', { resolver })).rejects.toThrow(/could not resolve/);
  });

  it('checks an IP literal without resolving it', async () => {
    const { resolver, calls } = resolverReturning([{ address: '93.184.216.34', family: 4 }]);
    await expect(resolveSafeOutbound('https://127.0.0.1/feed', { resolver })).rejects.toThrow(
      /destination address is not allowed/,
    );
    expect(calls).toEqual([]);

    const allowed = await resolveSafeOutbound('https://8.8.8.8/feed', { resolver });
    expect(allowed.address).toBe('8.8.8.8');
  });

  it('refuses plain http in production but allows it in development', async () => {
    const { resolver } = resolverReturning([{ address: '93.184.216.34', family: 4 }]);
    await expect(resolveSafeOutbound('http://example.com/feed', { resolver, allowHttp: false })).rejects.toThrow(
      /only https/,
    );
    await expect(resolveSafeOutbound('http://example.com/feed', { resolver, allowHttp: true })).resolves.toBeTruthy();
  });

  it('refuses a non-http scheme', async () => {
    const { resolver } = resolverReturning([{ address: '93.184.216.34', family: 4 }]);
    await expect(resolveSafeOutbound('file:///etc/passwd', { resolver, allowHttp: true })).rejects.toThrow(
      /only http\/https/,
    );
  });
});

describe('collectCapped', () => {
  it('returns the body when it is under the cap', async () => {
    const stream = Readable.from([Buffer.from('{"a":'), Buffer.from('1}')]);
    const buffer = await collectCapped(stream, 1024);
    expect(buffer.toString()).toBe('{"a":1}');
  });

  it('rejects while streaming, before the whole body is buffered', async () => {
    const stream = Readable.from([Buffer.from('x'.repeat(600)), Buffer.from('x'.repeat(600))]);
    await expect(collectCapped(stream, 1000)).rejects.toThrow(/exceeds 1000 bytes/);
  });

  it('handles string chunks', async () => {
    const stream = Readable.from(['ab', 'cd']);
    expect((await collectCapped(stream, 10)).toString()).toBe('abcd');
  });
});

describe('assertNotRedirect', () => {
  it.each([301, 302, 303, 307, 308])('refuses %i', (status) => {
    expect(() => assertNotRedirect(status)).toThrow(/redirect not allowed/);
  });

  it('allows 2xx and 4xx', () => {
    expect(() => assertNotRedirect(200)).not.toThrow();
    expect(() => assertNotRedirect(404)).not.toThrow();
  });
});
