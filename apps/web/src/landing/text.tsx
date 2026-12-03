import type { ReactNode } from 'react';

/**
 * Renders plain text typed in the admin: blank lines separate paragraphs, single line breaks
 * are kept. No HTML or Markdown is interpreted, so nothing typed in the admin can inject markup.
 */
export function Paragraphs({ text }: { text: string }): ReactNode {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((paragraph, i) => (
      <p key={i}>
        {paragraph.split('\n').map((line, j, lines) => (
          <span key={j}>
            {line}
            {j < lines.length - 1 && <br />}
          </span>
        ))}
      </p>
    ));
}
