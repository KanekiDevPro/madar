// Empty fields use the legacy view shape so older saved views remain readable.
/** @param {any} view */
export function savedFleetFilters(view) {
  const filters = {};
  if (typeof view?.account === 'string' && /^dc_[A-Za-z0-9-]{1,40}$/.test(view.account)) filters.account = view.account;
  if (typeof view?.region === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(view.region)) filters.region = view.region;
  if (['active', 'off', 'pending'].includes(view?.status)) filters.status = view.status;
  if (['name', 'region', 'status'].includes(view?.sort)) filters.sort = view.sort;
  if (view?.favoriteOnly === true) filters.favoriteOnly = true;
  return filters;
}

// Empty explicitly clears the comparison. Never use this value for cloud or notification limits.
/** @param {unknown} value */
export function validPeriodLimit(value) {
  return value==='' || (typeof value==='string' && /^[A-Z]{3}:(?:0|[1-9]\d{0,8})\.\d{2}$/.test(value) && Number(value.slice(4))>0);
}
