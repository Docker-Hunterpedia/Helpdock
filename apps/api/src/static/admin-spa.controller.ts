import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Env } from '@helpdock/config';
import { DEFAULT_APP_NAME } from '@helpdock/schemas';
import { Controller, Get, Inject, NotFoundException, Optional, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../auth/route-declaration.js';
import { storageOrigin } from '../media/storage.js';
import { ADMIN_DIST, ENV, HOST_PAGES } from '../runtime/tokens.js';
import {
  cacheControlFor,
  contentTypeFor,
  INDEX_FILE,
  isApiPath,
  resolveAssetPath,
} from './admin-assets.js';
import {
  adminContentSecurityPolicy,
  assetContentSecurityPolicy,
} from './content-security-policy.js';
import { InstallInfoService } from './install-info.service.js';
import { hasCspNonceMeta, rewriteCspNonce, rewriteInstallMeta } from './install-meta.js';
import { isManifest, renameManifest } from './web-manifest.js';

/** The rating page (M1-12), the one page of this build a customer opens. */
const CUSTOMER_PAGE = '/csat/';

/** Pages a host other than the install's is answered with (the help center, M5-03). */
export interface HostPages {
  serves(request: FastifyRequest): Promise<boolean>;
  serve(request: FastifyRequest, reply: FastifyReply): Promise<void>;
}

/**
 * The admin SPA on the admin host (ARCHITECTURE §3). One catch-all route: a
 * request for a file in the build gets that file, everything else gets
 * `index.html` so the client router can take over. `/api/*` is excluded, because
 * a missing endpoint is a 404 and not a page.
 *
 * Fastify's router prefers a static route to a wildcard, so `/health`, `/ready`
 * and every declared `/api/…` route still win over this one.
 *
 * A brand's verified help center host is not the admin's: its pages have no
 * prefix to route on, so this catch-all asks {@link HostPages} first and hands
 * the request over when the host is one (ADR 0015).
 */
@Controller()
export class AdminSpaController {
  readonly #root: string | undefined;
  readonly #installInfo: InstallInfoService;
  readonly #hostPages: HostPages | undefined;
  readonly #mediaOrigin: string;
  /** The build never changes while the process runs, so each file is read once. */
  #index: string | undefined;
  readonly #manifests = new Map<string, string>();

  constructor(
    @Inject(ADMIN_DIST) root: string | undefined,
    @Inject(InstallInfoService) installInfo: InstallInfoService,
    @Inject(ENV) env: Env,
    @Optional() @Inject(HOST_PAGES) hostPages?: HostPages,
  ) {
    this.#mediaOrigin = storageOrigin(env);
    this.#root = root;
    this.#installInfo = installInfo;
    this.#hostPages = hostPages;
  }

  // Fastify 5's router takes `/*` and nothing else: `{*path}` and `*path` are
  // path-to-regexp spellings, which it refuses with "Wildcard must be the last
  // character in the route". Nest hands the path to Fastify unchanged.
  @Get('*')
  @Public()
  async serve(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const pathname = request.url.split('?')[0] ?? '/';
    if (isApiPath(pathname)) {
      throw new NotFoundException('Unknown endpoint');
    }
    if (this.#hostPages !== undefined && (await this.#hostPages.serves(request))) {
      await this.#hostPages.serve(request, reply);
      return;
    }

    const root = this.#root;
    if (root === undefined) {
      throw new NotFoundException('This process serves no admin build (ADMIN_DIST_DIR)');
    }

    const asset = resolveAssetPath(root, pathname);
    if (asset === undefined || asset === INDEX_FILE) {
      await this.#sendIndex(root, reply, pathname.startsWith(CUSTOMER_PAGE));
      return;
    }

    // After the host check above, so a manifest answers only where it did before.
    if (isManifest(asset)) {
      await this.#sendManifest(root, asset, reply);
      return;
    }

    const policy = assetContentSecurityPolicy(asset);
    if (policy !== undefined) {
      reply.header('content-security-policy', policy);
    }
    const contentType = contentTypeFor(asset);
    if (contentType !== undefined) {
      reply.type(contentType);
    }
    await reply
      .header('cache-control', cacheControlFor(asset))
      .sendFile(asset, root, { cacheControl: false });
  }

  async #sendManifest(root: string, asset: string, reply: FastifyReply): Promise<void> {
    let built = this.#manifests.get(asset);
    if (built === undefined) {
      built = await readFile(path.join(root, asset), 'utf8');
      this.#manifests.set(asset, built);
    }
    await reply
      .header('cache-control', cacheControlFor(asset))
      .type(contentTypeFor(asset) as string)
      .send(renameManifest(built, await this.#installInfo.appName()));
  }

  async #sendIndex(root: string, reply: FastifyReply, forCustomer: boolean): Promise<void> {
    // Two requests racing here both read the file, which costs one extra read
    // and never a wrong answer. Caching the promise instead would cache a
    // rejection for the life of the process.
    this.#index ??= await readFile(path.join(root, INDEX_FILE), 'utf8');
    const nonce = hasCspNonceMeta(this.#index) ? randomBytes(16).toString('base64url') : undefined;

    const info = await this.#installInfo.read();
    // The app's name is the staff's own: a customer's tab or link preview never shows it.
    const installHtml = rewriteInstallMeta(
      this.#index,
      forCustomer ? { ...info, appName: DEFAULT_APP_NAME } : info,
    );
    const html = nonce === undefined ? installHtml : rewriteCspNonce(installHtml, nonce);
    await reply
      .header('cache-control', cacheControlFor(INDEX_FILE))
      // Replaces the `default-src 'none'` every api response carries, which is
      // right for JSON and would keep this page from loading anything at all.
      .header(
        'content-security-policy',
        adminContentSecurityPolicy(this.#index, this.#mediaOrigin, nonce),
      )
      .type('text/html; charset=utf-8')
      .send(html);
  }
}
