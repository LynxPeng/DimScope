export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHTML = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
