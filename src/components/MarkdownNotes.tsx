import { Fragment, type ReactNode } from 'react';
import { api } from '../api/tauri';
import { isSafeHttpUrl } from '../utils/sanitize';

interface MarkdownNotesProps {
  content: string;
  compact?: boolean;
}

interface ListItemNode {
  text: string;
  children: string[];
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /`([^`\n]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|(https?:\/\/[^\s<>()]+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${idx++}`;

    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-white/[0.07] text-amber-300 font-mono text-[0.9em]"
        >
          {match[1]}
        </code>
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safe = isSafeHttpUrl(match[3]);
      if (safe) {
        nodes.push(
          <button
            key={key}
            type="button"
            onClick={() => void api.openExternalUrl(safe)}
            className="text-amber-300 hover:underline break-all text-left cursor-pointer"
          >
            {match[2]}
          </button>
        );
      } else {
        nodes.push(match[0]);
      }
    } else if (match[4] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-zinc-100">
          {renderInline(match[4], `${key}-b`)}
        </strong>
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <em key={key} className="italic text-zinc-200">
          {renderInline(match[5], `${key}-i`)}
        </em>
      );
    } else if (match[6] !== undefined) {
      let rawUrl = match[6];
      let trailing = '';
      while (rawUrl.length > 0 && /[.,;:!?)]$/.test(rawUrl)) {
        const lastChar = rawUrl[rawUrl.length - 1];
        if (lastChar === ')' && rawUrl.includes('(')) break;
        trailing = lastChar + trailing;
        rawUrl = rawUrl.slice(0, -1);
      }
      const safe = isSafeHttpUrl(rawUrl);
      if (safe) {
        nodes.push(
          <Fragment key={key}>
            <button
              type="button"
              onClick={() => void api.openExternalUrl(safe)}
              className="text-amber-300 hover:underline break-all text-left cursor-pointer"
            >
              {rawUrl}
            </button>
            {trailing}
          </Fragment>
        );
      } else {
        nodes.push(match[0]);
      }
    }

    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function MarkdownNotes({ content, compact = false }: MarkdownNotesProps) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockIdx = 0;

  const isBlockStart = (line: string): boolean => {
    const t = line.trim();
    return (
      !t ||
      t.startsWith('```') ||
      /^#{1,4}\s+/.test(t) ||
      /^([-*_])\1{2,}$/.test(t) ||
      t.startsWith('>') ||
      /^[-*]\s+/.test(t) ||
      /^\d+\.\s+/.test(t)
    );
  };

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const key = `blk-${blockIdx++}`;

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre
          key={key}
          className="rounded-lg bg-[#0b0d12] border border-white/[0.06] p-2.5 overflow-x-auto font-mono text-[11px] text-zinc-300"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push(<hr key={key} className="border-white/[0.08] my-2" />);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const sizeClass = compact
        ? level <= 2
          ? 'text-xs font-semibold text-zinc-100'
          : 'text-[11px] font-semibold text-zinc-200 uppercase tracking-wider'
        : level === 1
          ? 'text-sm font-bold text-zinc-100'
          : level === 2
            ? 'text-[13px] font-semibold text-zinc-100'
            : 'text-xs font-semibold text-amber-300 uppercase tracking-wider';
      blocks.push(
        <div key={key} className={`${sizeClass} pt-1`}>
          {renderInline(headingText, key)}
        </div>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key}
          className="border-l-2 border-amber-500/50 pl-3 py-0.5 text-zinc-400 italic space-y-1"
        >
          {quoteLines.map((ql, qi) => (
            <p key={`${key}-q-${qi}`}>{renderInline(ql, `${key}-q-${qi}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list (supports 1 level of indented nested items)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const curRaw = lines[i];
        const curTrim = curRaw.trim();
        if (!curTrim) break;
        const indentedSub = curRaw.match(/^\s{2,}[-*]\s+(.*)$/);
        if (indentedSub && items.length > 0) {
          items[items.length - 1].children.push(indentedSub[1]);
          i += 1;
          continue;
        }
        const topItem = curTrim.match(/^[-*]\s+(.*)$/);
        if (!topItem) break;
        items.push({ text: topItem[1], children: [] });
        i += 1;
      }
      blocks.push(
        <ul
          key={key}
          className={`list-disc pl-4 ${compact ? 'space-y-1' : 'space-y-1.5'} text-zinc-300`}
        >
          {items.map((item, liIdx) => (
            <li key={`${key}-li-${liIdx}`} className="leading-relaxed">
              <span>{renderInline(item.text, `${key}-li-${liIdx}`)}</span>
              {item.children.length > 0 && (
                <ul className="list-disc pl-4 mt-1 space-y-1 text-zinc-400">
                  {item.children.map((sub, subIdx) => (
                    <li key={`${key}-li-${liIdx}-sub-${subIdx}`}>
                      {renderInline(sub, `${key}-li-${liIdx}-sub-${subIdx}`)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const ord = lines[i].trim().match(/^\d+\.\s+(.*)$/);
        if (!ord) break;
        items.push(ord[1]);
        i += 1;
      }
      blocks.push(
        <ol
          key={key}
          className={`list-decimal pl-4 ${compact ? 'space-y-1' : 'space-y-1.5'} text-zinc-300`}
        >
          {items.map((item, liIdx) => (
            <li key={`${key}-oli-${liIdx}`} className="leading-relaxed">
              {renderInline(item, `${key}-oli-${liIdx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStart(lines[i])) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={key} className="leading-relaxed text-zinc-300">
        {renderInline(paraLines.join(' '), key)}
      </p>
    );
  }

  return (
    <div
      className={
        compact
          ? 'space-y-2 text-[11px] text-zinc-300'
          : 'space-y-2.5 text-xs text-zinc-300'
      }
    >
      {blocks}
    </div>
  );
}
