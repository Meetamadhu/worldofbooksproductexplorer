const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');

// Same-origin /api when the separate Nest server is not configured.
// That is what the Vercel deployment uses.
export const API_BASE_URL = configured || '/api';

export const ITEMS_PER_PAGE = 12;

export const CURRENCY_SYMBOL = '£';

export const DEFAULT_PRODUCT_IMAGE = 'https://via.placeholder.com/300x450?text=No+Image';
