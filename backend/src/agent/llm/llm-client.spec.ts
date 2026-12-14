import { LlmClient, LlmError, PINNED_MODEL, readLlmConfig } from './llm-client';

/**
 * A3.5 — the provider boundary.
 *
 * These tests never touch the network: `fetch` is replaced. What they pin is the
 * promise the product makes when it adds an external model — that it is off without a
 * key, that it cannot be pointed at another model, that a hallucinated tool is a
 * refusal, and that a provider error never leaks its body into a response.
 */

const ENV = (over: Record<string, string | undefined> = {}) => ({
  LLM_BASE_URL: 'https://api.gapgpt.ir/v1',
  LLM_API_KEY: 'test-key',
  LLM_MODEL: PINNED_MODEL,
  ...over,
});

describe('readLlmConfig', () => {
  it('is null without a key — an unconfigured deployment behaves as before', () => {
    expect(readLlmConfig(ENV({ LLM_API_KEY: '' }) as NodeJS.ProcessEnv)).toBeNull();
    expect(readLlmConfig(ENV({ LLM_BASE_URL: '' }) as NodeJS.ProcessEnv)).toBeNull();
  });

  it('refuses a model other than the pinned one', () => {
    expect(() => readLlmConfig(ENV({ LLM_MODEL: 'gpt-4o' }) as NodeJS.ProcessEnv)).toThrow(/pinned/);
  });

  it('strips a trailing slash so the path is not doubled', () => {
    const config = readLlmConfig(ENV({ LLM_BASE_URL: 'https://api.gapgpt.ir/v1/' }) as NodeJS.ProcessEnv);
    expect(config?.baseUrl).toBe('https://api.gapgpt.ir/v1');
  });

  it('defaults the model to the pinned one when unset', () => {
    const config = readLlmConfig(ENV({ LLM_MODEL: undefined }) as NodeJS.ProcessEnv);
    expect(config?.model).toBe(PINNED_MODEL);
  });
});

const TOOLS = [
  { name: 'tasks.list', description: 'list tasks' },
  { name: 'notes.create', description: 'create a note' },
];

function client(over: Record<string, string | undefined> = {}) {
  return new LlmClient(readLlmConfig(ENV(over) as NodeJS.ProcessEnv));
}

function mockFetch(impl: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  global.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return impl(url, init);
  }) as unknown as typeof fetch;
  return calls;
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const completion = (content: string) => jsonResponse({ choices: [{ message: { content } }] });

describe('LlmClient', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is not configured without a key, and refuses to be called', async () => {
    const unconfigured = new LlmClient(readLlmConfig(ENV({ LLM_API_KEY: '' }) as NodeJS.ProcessEnv));
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.chooseTool('سلام', TOOLS)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('sends the pinned model and only the tool names — never user data', async () => {
    const calls = mockFetch(async () => completion(JSON.stringify({ tool: 'tasks.list', input: { limit: 5 } })));
    const llm = client();

    const choice = await llm.chooseTool('چند کار باز دارم؟', TOOLS);
    expect(choice).toEqual({ tool: 'tasks.list', input: { limit: 5 } });

    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe(PINNED_MODEL);
    expect(calls[0].url).toBe('https://api.gapgpt.ir/v1/chat/completions');
    // The payload carries the question and the tool catalogue, nothing else.
    const userMessage = body.messages.find((message: { role: string }) => message.role === 'user').content;
    const parsed = JSON.parse(userMessage);
    expect(Object.keys(parsed).sort()).toEqual(['question', 'tools']);
    expect(parsed.tools).toEqual(TOOLS);
  });

  it('accepts `arguments` as the spelling of `input`', async () => {
    // Observed from deepseek-v4-flash: it sometimes answers with the OpenAI
    // function-calling key. A correct choice must not become a refusal over a key name.
    mockFetch(async () => completion(JSON.stringify({ tool: 'tasks.list', arguments: { limit: 3 } })));
    await expect(client().chooseTool('سه کار', TOOLS)).resolves.toEqual({ tool: 'tasks.list', input: { limit: 3 } });
  });

  it('treats a hallucinated tool as a refusal, not a call', async () => {
    mockFetch(async () => completion(JSON.stringify({ tool: 'tasks.nuke', input: {} })));
    await expect(client().chooseTool('همه را پاک کن', TOOLS)).rejects.toMatchObject({ code: 'REFUSED' });
  });

  it('treats an explicit null tool as a refusal', async () => {
    mockFetch(async () => completion(JSON.stringify({ tool: null, reason: 'no tool fits' })));
    await expect(client().chooseTool('قیمت دلار؟', TOOLS)).rejects.toMatchObject({ code: 'REFUSED' });
  });

  it('reports malformed content without guessing', async () => {
    mockFetch(async () => completion('not json at all'));
    await expect(client().chooseTool('سلام', TOOLS)).rejects.toMatchObject({ code: 'MALFORMED' });
  });

  it('reports an HTTP failure by status only, never the provider body', async () => {
    mockFetch(async () => jsonResponse({ error: { message: 'invalid api key sk-abc123' } }, 401));
    await expect(client().chooseTool('سلام', TOOLS)).rejects.toMatchObject({ code: 'HTTP' });
    try {
      await client().chooseTool('سلام', TOOLS);
    } catch (error) {
      // The message must not contain the provider's text (which may echo the key).
      expect((error as LlmError).message).not.toContain('sk-abc123');
      expect((error as LlmError).message).toContain('401');
    }
  });

  it('times out instead of hanging', async () => {
    mockFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const llm = new LlmClient(readLlmConfig(ENV({ LLM_TIMEOUT_MS: '10' }) as NodeJS.ProcessEnv));
    await expect(llm.chooseTool('سلام', TOOLS)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});
