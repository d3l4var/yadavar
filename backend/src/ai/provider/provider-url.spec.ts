import { assertProviderUrl } from './provider-url';
import { extractModelIds } from './provider.service';

describe('BYOK provider URL guard', () => {
  it('accepts an https /v1 base URL and normalises trailing slashes', () => {
    expect(assertProviderUrl('https://api.openrouter.ai/api/v1/')).toBe('https://api.openrouter.ai/api/v1');
    expect(assertProviderUrl('  https://api.groq.com/openai/v1 ')).toBe('https://api.groq.com/openai/v1');
  });

  it('refuses cleartext to a public host', () => {
    expect(() => assertProviderUrl('http://api.openrouter.ai/api/v1')).toThrow(/https/);
  });

  it('refuses private, loopback and single-label hosts', () => {
    expect(() => assertProviderUrl('https://10.0.0.8/v1')).toThrow(/Private|Local/);
    expect(() => assertProviderUrl('https://192.168.1.4/v1')).toThrow(/Private|Local/);
    expect(() => assertProviderUrl('https://127.0.0.1/v1')).toThrow(/Local/);
    expect(() => assertProviderUrl('https://localhost/v1')).toThrow(/Local/);
    expect(() => assertProviderUrl('https://169.254.169.254/v1')).toThrow(/Private|Local/);
    expect(() => assertProviderUrl('https://intranet/v1')).toThrow(/Private/);
    expect(() => assertProviderUrl('https://service.internal/v1')).toThrow(/Private/);
  });

  it('allows loopback over http only when the deployment opts in', () => {
    expect(() => assertProviderUrl('http://127.0.0.1:4599/v1')).toThrow(/Local/);
    expect(assertProviderUrl('http://127.0.0.1:4599/v1', { allowLocal: true })).toBe('http://127.0.0.1:4599/v1');
  });

  it('refuses credentials, queries and a missing /v1', () => {
    expect(() => assertProviderUrl('https://me:secret@api.example.com/v1')).toThrow(/credentials/);
    expect(() => assertProviderUrl('https://api.example.com/v1?key=1')).toThrow(/query/);
    expect(() => assertProviderUrl('https://api.example.com')).toThrow(/v1/);
    expect(() => assertProviderUrl('not a url')).toThrow(/not a valid URL/);
    expect(() => assertProviderUrl('   ')).toThrow(/required/);
  });
});

describe('BYOK model id extraction', () => {
  it('reads the OpenAI {data:[{id}]} shape, sorts and de-duplicates', () => {
    expect(extractModelIds({ data: [{ id: 'z-model' }, { id: 'a-model' }, { id: 'a-model' }] })).toEqual([
      'a-model',
      'z-model',
    ]);
  });

  it('reads the looser {models:[{id}|string]} shape and ignores junk', () => {
    expect(extractModelIds({ models: [{ id: 'm1' }, 'm2', null, { id: 5 }] })).toEqual(['m1', 'm2']);
  });

  it('returns nothing for an unexpected body', () => {
    expect(extractModelIds({})).toEqual([]);
    expect(extractModelIds(null)).toEqual([]);
  });
});
