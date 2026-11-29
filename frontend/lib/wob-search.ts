import https from 'https';

const APP_ID = 'AR33G9NJGJ';
const SEARCH_KEY = '96c16938971ef89ae1d14e21494e2114';
const INDEX = 'shopify_products';

export interface WobHit {
  objectID: string;
  shortTitle?: string;
  longTitle?: string;
  author?: string | null;
  isbn13?: string | null;
  publisher?: string | null;
  fromPrice?: number | null;
  imageURL?: string | null;
  productHandle?: string | null;
  descriptionLong?: string | null;
  descriptionShort?: string | null;
  datePublished?: string | null;
  hierarchicalCategories?: { lvl0?: string; lvl1?: string };
  categories?: string[];
}

export interface WobSearchResult {
  hits: WobHit[];
  nbHits: number;
  page: number;
  hitsPerPage: number;
  facets?: Record<string, Record<string, number>>;
}

function algoliaRequest(params: string): Promise<WobSearchResult> {
  const body = JSON.stringify({
    requests: [{ indexName: INDEX, params }],
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'algolia.worldofbooks.com',
        path: '/1/indexes/*/queries',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'x-algolia-application-id': APP_ID,
          'x-algolia-api-key': SEARCH_KEY,
          origin: 'https://www.worldofbooks.com',
          referer: 'https://www.worldofbooks.com/',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode || 500) >= 400) {
            reject(new Error(`World of Books search failed (${res.statusCode})`));
            return;
          }
          try {
            const json = JSON.parse(text);
            resolve(json.results[0] as WobSearchResult);
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(20000, () => {
      req.destroy(new Error('World of Books search timed out'));
    });
    req.write(body);
    req.end();
  });
}

export function searchBooks(options: {
  query?: string;
  page?: number;
  limit?: number;
  facetFilters?: string[];
  facets?: string[];
}): Promise<WobSearchResult> {
  const params = new URLSearchParams();
  params.set('query', options.query || '');
  params.set('page', String(options.page ?? 0));
  params.set('hitsPerPage', String(options.limit ?? 12));
  params.set('filters', 'fromPrice > 0');
  params.set('analytics', 'false');
  params.set('clickAnalytics', 'false');
  if (options.facetFilters?.length) {
    params.set('facetFilters', JSON.stringify(options.facetFilters));
  }
  if (options.facets?.length) {
    params.set('facets', JSON.stringify(options.facets));
    params.set('maxValuesPerFacet', '40');
  }
  return algoliaRequest(params.toString());
}
