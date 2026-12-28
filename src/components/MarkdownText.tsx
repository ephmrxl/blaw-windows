// Renderer Markdown ringan & aman (tanpa dangerouslySetInnerHTML).
// Mendukung heading (#), daftar (- / *), blockquote (>), **tebal**, *miring*, dan `kode`.
import type { ReactNode } from "react";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIndex = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${tokenIndex++}`;
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[0.85em] dark:bg-slate-800"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownText({
  content,
  className = "",
}: {
  content: string;
  className?: string;
}) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: ReactNode[] = [];

  const flushList = (key: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key} className="list-disc space-y-0.5 pl-5">
        {listItems}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    const key = `md-${index}`;

    if (!line) {
      flushList(`list-before-${index}`);
      return;
    }

    const bulletMatch = line.match(/^[-*]\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(
        <li key={key}>{renderInline(bulletMatch[1], `${key}-li`)}</li>,
      );
      return;
    }

    flushList(`list-end-${index}`);

    if (line.startsWith("### ")) {
      blocks.push(
        <h4 key={key} className="text-xs font-semibold text-foreground">
          {renderInline(line.slice(4), `${key}-h4`)}
        </h4>,
      );
      return;
    }
    if (line.startsWith("## ") || line.startsWith("# ")) {
      const stripped = line.replace(/^#{1,2}\s+/, "");
      blocks.push(
        <h3 key={key} className="text-sm font-semibold text-foreground">
          {renderInline(stripped, `${key}-h3`)}
        </h3>,
      );
      return;
    }
    if (line.startsWith("> ")) {
      blocks.push(
        <blockquote
          key={key}
          className="border-l-2 border-primary/50 pl-3 italic text-slate-500 dark:text-slate-400"
        >
          {renderInline(line.slice(2), `${key}-q`)}
        </blockquote>,
      );
      return;
    }

    blocks.push(
      <p key={key} className="leading-relaxed">
        {renderInline(line, `${key}-p`)}
      </p>,
    );
  });

  flushList("list-final");

  return <div className={`flex flex-col gap-1.5 ${className}`}>{blocks}</div>;
}
