const configuredOrigin = import.meta.env.VITE_API_URL?.trim();

export const apiOrigin = configuredOrigin
  ? configuredOrigin.replace(/\/+$/, '')
  : window.location.origin;
