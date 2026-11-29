import { NextRequest, NextResponse } from 'next/server';
import {
  categoryBySlug,
  listCategories,
  listNavigations,
  listProducts,
  productById,
  queryFromTarget,
  slugify,
} from '@/lib/wob-catalog';
import { searchBooks } from '@/lib/wob-search';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface ScrapeJob {
  id: string;
  targetUrl: string;
  targetType: string;
  status: 'completed' | 'failed' | 'in_progress';
  startedAt: string;
  finishedAt?: string;
  errorLog?: string;
  createdAt: string;
  updatedAt: string;
  itemsScraped?: number;
}

const COOKIE = 'wob_jobs';

function memoryJobs(): ScrapeJob[] {
  const store = globalThis as { __wobJobs?: ScrapeJob[] };
  if (!store.__wobJobs) store.__wobJobs = [];
  return store.__wobJobs;
}

function readCookieJobs(request: NextRequest): ScrapeJob[] {
  const raw = request.cookies.get(COOKIE)?.value;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mergeJobs(request: NextRequest): ScrapeJob[] {
  const byId = new Map<string, ScrapeJob>();
  for (const job of [...readCookieJobs(request), ...memoryJobs()]) {
    byId.set(job.id, job);
  }
  return Array.from(byId.values()).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 20);
}

function rememberJob(request: NextRequest, job: ScrapeJob): ScrapeJob[] {
  const jobs = [job, ...mergeJobs(request).filter((item) => item.id !== job.id)].slice(0, 8);
  memoryJobs().unshift(job);
  return jobs;
}

function json(data: unknown, jobs?: ScrapeJob[], status = 200) {
  const response = NextResponse.json(data, { status });
  if (jobs) {
    response.cookies.set(COOKIE, JSON.stringify(jobs), {
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
      sameSite: 'lax',
    });
  }
  return response;
}

async function runScrape(targetUrl: string, targetType: string) {
  const startedAt = new Date().toISOString();
  const { query, facetFilters } = targetType === 'navigation'
    ? { query: '', facetFilters: undefined }
    : queryFromTarget(targetType, targetUrl);

  if (targetType === 'navigation') {
    const navigations = await listNavigations();
    if (navigations.length === 0) {
      throw new Error('No navigation headings were returned');
    }
    return {
      itemsScraped: navigations.length,
      startedAt,
    };
  }

  const result = await searchBooks({
    query: targetType === 'navigation' ? '' : query,
    limit: targetType === 'product' ? 1 : 24,
    facetFilters,
  });

  if (!result.hits.length) {
    throw new Error(`No products found for ${targetUrl}`);
  }

  return {
    itemsScraped: result.hits.length,
    startedAt,
  };
}

async function handle(method: string, path: string[], request: NextRequest): Promise<{ body: unknown; jobs?: ScrapeJob[] }> {
  const [root, second, third] = path;

  if (method === 'GET' && root === 'health') {
    return { body: { status: 'ok' } };
  }

  if (method === 'GET' && root === 'navigation' && !second) {
    return { body: await listNavigations() };
  }

  if (method === 'GET' && root === 'navigation' && second) {
    const navigations = await listNavigations();
    const found = navigations.find(
      (item) => item.id === second || item.slug === second || slugify(second) === item.slug,
    );
    if (!found) throw new Error('Not found');
    return { body: found };
  }

  if (method === 'GET' && root === 'categories' && !second) {
    return { body: await listCategories() };
  }

  if (method === 'GET' && root === 'categories' && second === 'navigation' && third) {
    return { body: await listCategories(decodeURIComponent(third)) };
  }

  if (method === 'GET' && root === 'categories' && second === 'slug' && third) {
    const category = await categoryBySlug(decodeURIComponent(third));
    if (!category) throw new Error('Not found');
    return { body: category };
  }

  if (method === 'GET' && root === 'categories' && second) {
    const category = await categoryBySlug(decodeURIComponent(second));
    if (!category) throw new Error('Not found');
    return { body: category };
  }

  if (method === 'GET' && root === 'products' && second === 'category' && third) {
    const category = await categoryBySlug(decodeURIComponent(third));
    if (!category) throw new Error('Not found');
    const { searchParams } = request.nextUrl;
    return {
      body: await listProducts({
        page: Number(searchParams.get('page') || 1),
        limit: Number(searchParams.get('limit') || 12),
        search: searchParams.get('search') || undefined,
        sortBy: searchParams.get('sortBy') || undefined,
        facet: category.facet,
      }),
    };
  }

  if (method === 'GET' && root === 'products' && second) {
    const product = await productById(decodeURIComponent(second));
    if (!product) throw new Error('Not found');
    return { body: product };
  }

  if (method === 'GET' && root === 'products') {
    const { searchParams } = request.nextUrl;
    return {
      body: await listProducts({
        page: Number(searchParams.get('page') || 1),
        limit: Number(searchParams.get('limit') || 12),
        search: searchParams.get('search') || undefined,
        sortBy: searchParams.get('sortBy') || undefined,
      }),
    };
  }

  if (method === 'GET' && root === 'scraper' && second === 'jobs' && !third) {
    return { body: mergeJobs(request) };
  }

  if (method === 'GET' && root === 'scraper' && (second === 'job' || second === 'jobs') && third) {
    const job = mergeJobs(request).find((item) => item.id === third);
    if (!job) throw new Error('Not found');
    return { body: job };
  }

  if (method === 'GET' && root === 'history') {
    return { body: [] };
  }

  if (method === 'POST' && root === 'history') {
    const payload = await request.json().catch(() => ({}));
    return {
      body: {
        id: `history-${Date.now()}`,
        productId: payload.productId,
        viewedAt: new Date().toISOString(),
      },
    };
  }

  if (method === 'POST' && root === 'scraper' && (second === 'trigger' || second === 'scrape-worldofbooks')) {
    const payload = second === 'trigger'
      ? await request.json().catch(() => ({}))
      : { targetUrl: 'https://www.worldofbooks.com', targetType: 'navigation' };
    const targetUrl = String(payload.targetUrl || '');
    const targetType = String(payload.targetType || 'navigation');
    if (!targetUrl) throw new Error('targetUrl is required');

    const createdAt = new Date().toISOString();
    try {
      const outcome = await runScrape(targetUrl, targetType);
      const job: ScrapeJob = {
        id: `job-${Date.now()}`,
        targetUrl,
        targetType,
        status: 'completed',
        startedAt: outcome.startedAt,
        finishedAt: new Date().toISOString(),
        createdAt,
        updatedAt: new Date().toISOString(),
        itemsScraped: outcome.itemsScraped,
      };
      return { body: job, jobs: rememberJob(request, job) };
    } catch (error) {
      const job: ScrapeJob = {
        id: `job-${Date.now()}`,
        targetUrl,
        targetType,
        status: 'failed',
        startedAt: createdAt,
        finishedAt: new Date().toISOString(),
        errorLog: error instanceof Error ? error.message : 'Scrape failed',
        createdAt,
        updatedAt: new Date().toISOString(),
      };
      return { body: job, jobs: rememberJob(request, job) };
    }
  }

  throw new Error('Not found');
}

async function respond(request: NextRequest, path: string[] | undefined, method: string) {
  try {
    const result = await handle(method, path || [], request);
    return json(result.body, result.jobs);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Request failed';
    return json({ message }, undefined, message === 'Not found' ? 404 : 500);
  }
}

export function GET(request: NextRequest, context: { params: { path?: string[] } }) {
  return respond(request, context.params.path, 'GET');
}

export function POST(request: NextRequest, context: { params: { path?: string[] } }) {
  return respond(request, context.params.path, 'POST');
}
