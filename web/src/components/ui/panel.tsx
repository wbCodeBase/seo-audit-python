/** A titled card section. `flush` drops the body padding (for full-width tables). */
export function Panel({ title, description, actions, children, className = "", flush = false }: {
  title?: string; description?: React.ReactNode; actions?: React.ReactNode;
  children: React.ReactNode; className?: string; flush?: boolean;
}) {
  return (
    <section className={`card min-w-0 overflow-hidden ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {title && <h3 className="text-sm font-semibold tracking-tight">{title}</h3>}
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}
