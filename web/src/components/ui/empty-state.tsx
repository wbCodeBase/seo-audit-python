/** Friendly "nothing here yet" block with an optional next step. */
export function EmptyState({ title, children, icon = "○", action }: {
  title: string; children?: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode;
}) {
  return (
    <div className="grid place-items-center gap-2 px-6 py-12 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-lg text-muted" aria-hidden>{icon}</span>
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-ink-2">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
