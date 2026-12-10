import React from "react";

interface FormattedMessageProps {
  content: string;
}

/**
 * Renders inline text formatting (bold, italic, code).
 */
export const renderInlineFormatting = (text: string): React.ReactNode => {
  // Regex to match **bold** or *italic*
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);

  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={index} className="font-bold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return (
        <em key={index} className="italic text-slate-700 dark:text-slate-300">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });
};

/**
 * A specialized formatter for legal AI chat responses that renders
 * headers, bullet lists, numbered lists, and bold highlights clearly.
 */
export const FormattedMessage: React.FC<FormattedMessageProps> = ({ content }) => {
  if (!content) return null;

  const rawLines = content.split(/\r?\n/);

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
      {rawLines.map((line, idx) => {
        const trimmed = line.trim();

        // Empty line
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }

        // Heading 3 / Section title (e.g., "### Tiêu đề" or "### 1. ...")
        if (trimmed.startsWith("### ")) {
          return (
            <h4
              key={idx}
              className="font-bold text-base text-slate-900 dark:text-white pt-2 pb-1 border-b border-slate-100 dark:border-slate-800"
            >
              {renderInlineFormatting(trimmed.replace(/^###\s+/, ""))}
            </h4>
          );
        }

        // Bullet point list item (e.g., "- Điều kiện...", "* Trường hợp...")
        if (/^[-*•]\s+/.test(trimmed)) {
          const bulletText = trimmed.replace(/^[-*•]\s+/, "");
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-2 my-1">
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0" />
              <div className="flex-1 leading-relaxed">
                {renderInlineFormatting(bulletText)}
              </div>
            </div>
          );
        }

        // Numbered list item (e.g., "1. Trường hợp...", "2. Điều kiện...")
        if (/^\d+\.\s+/.test(trimmed)) {
          const match = trimmed.match(/^(\d+\.)\s+(.*)/);
          if (match) {
            return (
              <div key={idx} className="flex items-start gap-2 pl-1 my-1.5">
                <span className="font-bold text-slate-900 dark:text-white shrink-0 min-w-[1.25rem]">
                  {match[1]}
                </span>
                <div className="flex-1 leading-relaxed">
                  {renderInlineFormatting(match[2])}
                </div>
              </div>
            );
          }
        }

        // Standard paragraph
        return (
          <p key={idx} className="leading-relaxed">
            {renderInlineFormatting(trimmed)}
          </p>
        );
      })}
    </div>
  );
};

