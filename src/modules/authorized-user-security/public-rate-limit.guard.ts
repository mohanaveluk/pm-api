import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';

const WINDOW_MS = 15 * 60_000;
const MAX_REQUESTS = 10;

/**
 * Throttles the public account endpoints (activation, forgot / reset password):
 * at most MAX_REQUESTS per client address per route in WINDOW_MS. In-memory —
 * per API instance; with several instances behind a load balancer use a shared
 * store. Account-level limits (lockout, reset emails per hour) are in the
 * database and apply everywhere.
 */
@Injectable()
export class PublicRateLimitGuard implements CanActivate {
  private static readonly hits = new Map<string, number[]>();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const ip = String(req.ip ?? req.headers?.['x-forwarded-for'] ?? 'unknown');
    const key = `${ip}|${req.route?.path ?? req.url}`;
    const now = Date.now();
    const recent = (PublicRateLimitGuard.hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_REQUESTS) {
      throw new HttpException('Too many requests — please wait a few minutes and try again', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    PublicRateLimitGuard.hits.set(key, recent);
    if (PublicRateLimitGuard.hits.size > 10_000) PublicRateLimitGuard.prune(now);
    return true;
  }

  private static prune(now: number): void {
    for (const [k, v] of PublicRateLimitGuard.hits) {
      if (!v.some((t) => now - t < WINDOW_MS)) PublicRateLimitGuard.hits.delete(k);
    }
  }
}
