import { searchBooks, type WobHit, type WobSearchResult } from './wob-search';

export interface CatalogNavigation {
  id: string;
  title: string;
  slug: string;
  sourceUrl: string;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogCategory {
  id: string;
  navigationId: string;
  title: string;
  slug: string;
  description: string;
  sourceUrl: string;
  productCount: number;
  facet: string;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogProduct {
  id: string;
  categoryId: string;
  title: string;
  author: string | null;
  price: number | null;
  imageUrl: string | null;
  sourceUrl: string;
  createdAt: string;
  updatedAt: string;
  details: {
    id: string;
    productId: string;
    description?: string;
    isbn?: string;
    publisher?: string;
    publicationDate?: string;
    createdAt: string;
    updatedAt: string;
  };
}

const now = () => new Date().toISOString();

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function ukDateToIso(value?: string | null): string | undefined {
  if (!value) return undefined;
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return undefined;
  return new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))).toISOString();
}

export function toProduct(hit: WobHit): CatalogProduct {
  const timestamp = now();
  const categoryPath = hit.hierarchicalCategories?.lvl1 || hit.hierarchicalCategories?.lvl0 || 'Books';
  const id = hit.isbn13 || hit.objectID;
  const handle = hit.productHandle;
  return {
    id,
    categoryId: slugify(categoryPath),
    title: hit.shortTitle || hit.longTitle || 'Untitled',
    author: hit.author || null,
    price: typeof hit.fromPrice === 'number' ? hit.fromPrice : null,
    imageUrl: hit.imageURL || null,
    sourceUrl: handle
      ? `https://www.worldofbooks.com/en-gb/products/${handle}`
      : 'https://www.worldofbooks.com/en-gb',
    createdAt: timestamp,
    updatedAt: timestamp,
    details: {
      id: `${id}-detail`,
      productId: id,
      description: hit.descriptionLong || hit.descriptionShort || undefined,
      isbn: hit.isbn13 || undefined,
      publisher: hit.publisher || undefined,
      publicationDate: ukDateToIso(hit.datePublished),
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  };
}

function facetEntries(result: WobSearchResult, name: string): Array<[string, number]> {
  const facets = result.facets?.[name] || {};
  return Object.entries(facets).sort((a, b) => b[1] - a[1]);
}

export async function listNavigations(): Promise<CatalogNavigation[]> {
  const result = await searchBooks({
    limit: 0,
    facets: ['hierarchicalCategories.lvl0'],
  });
  const timestamp = now();
  return facetEntries(result, 'hierarchicalCategories.lvl0').map(([title, count]) => ({
    id: slugify(title),
    title,
    slug: slugify(title),
    sourceUrl: 'https://www.worldofbooks.com/en-gb',
    productCount: count,
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
}

export async function listCategories(parentTitle?: string): Promise<CatalogCategory[]> {
  const result = await searchBooks({
    limit: 0,
    facets: ['hierarchicalCategories.lvl1'],
  });
  const timestamp = now();
  return facetEntries(result, 'hierarchicalCategories.lvl1')
    .filter(([path]) => {
      if (!parentTitle) return true;
      const needle = parentTitle.trim().toLowerCase();
      return path.toLowerCase() === needle || path.toLowerCase().startsWith(`${needle} >`);
    })
    .map(([path, count]) => {
      const [parent, leaf] = path.split(' > ');
      const title = leaf || parent;
      return {
        id: slugify(path),
        navigationId: slugify(parent),
        title,
        slug: slugify(path),
        description: path,
        sourceUrl: `https://www.worldofbooks.com/en-gb/search?q=${encodeURIComponent(title)}`,
        productCount: count,
        facet: `hierarchicalCategories.lvl1:${path}`,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    });
}

export async function categoryBySlug(slug: string): Promise<CatalogCategory | null> {
  const categories = await listCategories();
  return (
    categories.find((category) => category.slug === slug || category.id === slug) ||
    null
  );
}

function sortProducts(products: CatalogProduct[], sortBy?: string): CatalogProduct[] {
  const copy = [...products];
  if (sortBy === 'price-asc') copy.sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
  if (sortBy === 'price-desc') copy.sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  if (sortBy === 'title-asc') copy.sort((a, b) => a.title.localeCompare(b.title));
  if (sortBy === 'title-desc') copy.sort((a, b) => b.title.localeCompare(a.title));
  return copy;
}

export async function listProducts(options: {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: string;
  facet?: string;
}): Promise<{ data: CatalogProduct[]; total: number; page: number; limit: number }> {
  const page = Math.max(1, options.page || 1);
  const limit = Math.min(48, Math.max(1, options.limit || 12));
  const result = await searchBooks({
    query: options.search || '',
    page: page - 1,
    limit,
    facetFilters: options.facet ? [options.facet] : undefined,
  });
  return {
    data: sortProducts(result.hits.map(toProduct), options.sortBy),
    total: result.nbHits,
    page,
    limit,
  };
}

export async function productById(id: string): Promise<CatalogProduct | null> {
  const byIsbn = await searchBooks({
    query: id,
    limit: 5,
  });
  const match = byIsbn.hits.find((hit) => hit.objectID === id || hit.isbn13 === id);
  if (match) return toProduct(match);

  const byHandle = await searchBooks({
    limit: 1,
    facetFilters: [`productHandle:${id}`],
  });
  return byHandle.hits[0] ? toProduct(byHandle.hits[0]) : null;
}

export function queryFromTarget(targetType: string, targetUrl: string): { query: string; facetFilters?: string[] } {
  if (targetType === 'product') {
    const handle = decodeURIComponent(targetUrl.split('/products/')[1] || '')
      .split('?')[0]
      .split('/')[0];
    const isbn = handle.match(/97[89]\d{10}/)?.[0];
    if (isbn) return { query: isbn };
    if (handle) return { query: handle.replace(/-/g, ' ') };
  }

  const slug = decodeURIComponent(targetUrl.split('/collections/')[1] || targetUrl.split('/').pop() || '')
    .split('?')[0]
    .replace(/-/g, ' ');
  const query = slug
    .replace(/\b(books|all|and|the|collection|en gb)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { query };
}
