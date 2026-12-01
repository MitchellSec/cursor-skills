import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer nofollow');
  }
  // Imagens remotas poderiam rastrear a leitura: só permite data: e caminhos relativos não resolvidos.
  if (node.tagName === 'IMG' && /^https?:/i.test(node.getAttribute('src') ?? '')) node.removeAttribute('src');
});

/** Renderiza Markdown não confiável (conteúdo de Skills) com sanitização. */
export function Markdown({ source }: { source: string }) {
  const html = useMemo(() => {
    const body = source.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\s*\r?\n/, '');
    return DOMPurify.sanitize(marked.parse(body, { async: false, gfm: true }) as string, { FORBID_TAGS: ['style', 'form', 'input', 'iframe'], FORBID_ATTR: ['style'] });
  }, [source]);
  // eslint-disable-next-line react/no-danger -- HTML sanitizado pelo DOMPurify acima
  return <div className="md-preview" dangerouslySetInnerHTML={{ __html: html }} />;
}
