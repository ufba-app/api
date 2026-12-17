import type { Request } from 'express';

/** URL pública do serviço: `PUBLIC_URL` se definida (atrás de proxy), senão deduzida da requisição. */
export function baseUrl(req: Request): string {
  const fixed = process.env.PUBLIC_URL;
  if (fixed) return fixed.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

/**
 * Endereço público do MCP e do OAuth que ele anuncia (metadados, `WWW-Authenticate`, links de download): `MCP_PUBLIC_URL`
 * quando o conector é servido sob outro domínio/prefixo (ex.: `https://espectro.tech/ufba`, por proxy que tira o prefixo);
 * senão, o mesmo de `baseUrl`. NÃO vale para o callback do Google nem para o painel: esses seguem `PUBLIC_URL`.
 */
export function mcpBaseUrl(req: Request): string {
  const fixed = process.env.MCP_PUBLIC_URL;
  if (fixed) return fixed.replace(/\/+$/, '');
  return baseUrl(req);
}

/** Caminho do `MCP_PUBLIC_URL` (ex.: `/ufba`), ou `''` quando não há prefixo. Serve às rotas `.well-known/<tipo>/<caminho>` (RFC 8414/9728). */
export function mcpPathPrefix(): string {
  const fixed = process.env.MCP_PUBLIC_URL;
  if (!fixed) return '';
  try {
    return new URL(fixed).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}
