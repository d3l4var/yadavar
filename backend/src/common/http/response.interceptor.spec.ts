import { of } from 'rxjs';
import { ResponseInterceptor } from './response.interceptor';

/** Unit tests for the response envelope (API Spec §4). */
describe('ResponseInterceptor', () => {
  const run = async (payload: unknown) => {
    const interceptor = new ResponseInterceptor();
    const next = { handle: () => of(payload) };
    let out: unknown;
    interceptor.intercept({} as never, next as never).subscribe((v) => {
      out = v;
    });
    return out;
  };

  it('wraps a plain object in { success, data }', async () => {
    await expect(run({ id: 'x' })).resolves.toEqual({ success: true, data: { id: 'x' } });
  });

  it('preserves an existing envelope', async () => {
    await expect(run({ success: true, data: [1, 2] })).resolves.toEqual({ success: true, data: [1, 2] });
  });

  it('passes { data, meta } through unchanged', async () => {
    const payload = { data: [1], meta: { total: 1 } };
    await expect(run(payload)).resolves.toEqual({ success: true, data: [1], meta: { total: 1 } });
  });

  it('never wraps plain text (Prometheus /metrics scrape)', async () => {
    const text = '# HELP yadavar_http_requests_total x\nyadavar_http_requests_total 1\n';
    await expect(run(text)).resolves.toBe(text);
  });

  it('maps undefined to null', async () => {
    await expect(run(undefined)).resolves.toEqual({ success: true, data: null });
  });
});
