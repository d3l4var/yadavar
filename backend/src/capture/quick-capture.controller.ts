import { Body, Controller, Get, Header, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../common/auth/public.decorator';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { Scopes, ServiceTokenGuard, type ServiceTokenRequest } from '../integrations/service-token.guard';
import { CaptureService } from './capture.service';

/**
 * Quick Capture from outside the app — P3.3, External Integration §9.
 *
 * The point is a thought that arrives when the app is not open: a bookmarklet, an
 * iOS Shortcut, a Telegram bot. Those cannot hold a login session, so this route
 * is authenticated by a **service token** with the `capture.write` scope, and the
 * token's owner becomes the owner of the captured item.
 *
 * The widget script below is served from the API rather than the SPA bundle: it
 * has to work on a page that has nothing to do with Yadavar, so it must be one
 * request, no framework, no build step.
 */

export const QuickCaptureSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
  suggested_type: z.enum(['auto', 'task', 'note']).optional(),
});

@Controller()
@Public() // service-token auth, not JWT — the global JwtAuthGuard must not run first
export class QuickCaptureController {
  constructor(private readonly capture: CaptureService) {}

  @Post('capture/quick')
  @UseGuards(ServiceTokenGuard)
  @Scopes('capture.write')
  @Throttle({ minute: { limit: 120, ttl: 60_000 }, hour: { limit: 5_000, ttl: 3_600_000 } })
  quick(@Req() req: ServiceTokenRequest, @Body(new ZodValidationPipe(QuickCaptureSchema)) body: z.infer<typeof QuickCaptureSchema>) {
    // The token decides whose memory this is; the request body never does.
    return this.capture.capture(req.serviceToken.user_id, body);
  }

  /**
   * The embeddable widget: `<script src="…/widget/capture.js" data-token="ydv_…">`.
   * Plain ES5-ish JS with no dependencies, because it will be pasted into pages we
   * do not control.
   */
  @Get('widget/capture.js')
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  @Throttle({ minute: { limit: 120, ttl: 60_000 } })
  widget(@Req() req: ServiceTokenRequest, @Res() res: Response) {
    const origin = `${req.protocol}://${req.get('host') ?? 'localhost'}`;
    res.send(WIDGET_SCRIPT.replace('__API_BASE__', `${origin}/api/v1`));
  }
}

/**
 * Kept as a string, not a template file: it is served verbatim and must not be
 * processed by any build step.
 */
const WIDGET_SCRIPT = `(function () {
  var script = document.currentScript;
  if (!script) return;
  var token = script.getAttribute('data-token');
  var api = '__API_BASE__';
  var label = script.getAttribute('data-label') || 'ثبت سریع در یادآور';
  var placeholder = script.getAttribute('data-placeholder') || 'چه چیزی در ذهن داری؟';

  var box = document.createElement('form');
  box.setAttribute('dir', 'auto');
  box.style.cssText = 'display:flex;gap:6px;font-family:inherit;max-width:520px';

  var input = document.createElement('input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.style.cssText = 'flex:1;padding:8px 10px;border:1px solid #d6d3d1;border-radius:10px;font:inherit';

  var button = document.createElement('button');
  button.type = 'submit';
  button.textContent = label;
  button.style.cssText = 'padding:8px 12px;border:0;border-radius:10px;background:#3a67b0;color:#fff;font:inherit;cursor:pointer';

  var status = document.createElement('span');
  status.style.cssText = 'align-self:center;font-size:12px;color:#57534e;min-width:4em';

  box.appendChild(input);
  box.appendChild(button);
  box.appendChild(status);
  script.parentNode.insertBefore(box, script.nextSibling);

  box.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!input.value.trim()) return;
    status.textContent = '…';
    fetch(api + '/capture/quick', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ content: input.value })
    })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function () {
        input.value = '';
        status.textContent = 'ثبت شد';
        setTimeout(function () { status.textContent = ''; }, 2500);
      })
      .catch(function (error) {
        status.textContent = 'ناموفق: ' + error.message;
      });
  });
})();`;
