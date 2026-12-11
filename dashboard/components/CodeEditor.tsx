"use client";

import React, { useRef } from "react";

interface CodeEditorProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function CodeEditor({
  id = "solidity-source",
  value,
  onChange,
  placeholder = "// Paste Solidity ^0.8.x source code here"
}: CodeEditorProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const lineCount = Math.max(value ? value.split("\n").length : 1, 1);

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = e.currentTarget.scrollTop;
    }
  };

  return (
    <div className="flex min-h-[420px] resize-y overflow-hidden rounded-lg border border-border bg-background focus-within:border-accent">
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-12 shrink-0 select-none overflow-hidden border-r border-border bg-surface-muted/40 py-3 pr-2.5 text-right font-mono text-xs leading-6 text-muted"
      >
        {Array.from({ length: lineCount }, (_, idx) => (
          <div key={idx + 1}>{idx + 1}</div>
        ))}
      </div>

      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={handleScroll}
        spellCheck={false}
        placeholder={placeholder}
        className="editor-scroll min-h-[420px] w-full flex-1 resize-none bg-transparent px-3.5 py-3 font-mono text-xs leading-6 text-foreground placeholder:text-muted focus:outline-none"
      />
    </div>
  );
}
