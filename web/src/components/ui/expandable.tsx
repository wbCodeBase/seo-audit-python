"use client";

import { useState } from "react";

/** Shows the first part of long content with a fade, and a button to read all of it. */
export function Expandable({ children, initiallyOpen = false, collapsedHeight = "10rem", more = "Read full answer" }: {
  children: React.ReactNode; initiallyOpen?: boolean; collapsedHeight?: string; more?: string;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <div>
      <div className="relative overflow-hidden" style={open ? undefined : { maxHeight: collapsedHeight }}>
        {children}
        {!open && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-surface to-transparent" />}
      </div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-2 text-sm font-medium text-accent hover:underline">
        {open ? "Show less" : more}
      </button>
    </div>
  );
}
