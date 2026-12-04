export const DEFAULT_FISH_MODEL='s2.1-pro-free';
export function normalizeFishModel(value){return String(value||DEFAULT_FISH_MODEL).trim().toLowerCase().replace(/[ _]+/g,'-')||DEFAULT_FISH_MODEL}
