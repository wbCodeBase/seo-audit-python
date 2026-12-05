/** Navigation icons (stroke, 24-unit grid). */
type P = { className?: string };
const s = (className = "size-4") => ({
  className, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
});

export const GridIcon = ({ className }: P) => (
  <svg {...s(className)}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
);
export const TargetIcon = ({ className }: P) => (
  <svg {...s(className)}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="0.5" fill="currentColor" /></svg>
);
export const AuditIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M14 3H6v18h6" /><path d="M14 3l4 4v3" /><path d="M9 8h4M9 12h3" /><circle cx="16.5" cy="16.5" r="3" /><path d="m21 21-2.4-2.4" /></svg>
);
export const QuestionIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M4 5h16v11H9l-5 4z" /><path d="M10 9a2 2 0 1 1 2.5 1.9c-.4.1-.5.4-.5.8v.3M12 13.5h.01" /></svg>
);
export const AnswerIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M5 4h14v16H5z" /><path d="M8 8h8M8 12h8M8 16h5" /></svg>
);
export const UsersIcon = ({ className }: P) => (
  <svg {...s(className)}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" /></svg>
);
export const CompareIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M8 3v18M16 3v18M3 8h5M16 16h5M3 16h5M16 8h5" /></svg>
);
export const PulseIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>
);
export const CoinIcon = ({ className }: P) => (
  <svg {...s(className)}><circle cx="12" cy="12" r="8.5" /><path d="M14.5 9.5c-.4-.9-1.4-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.1 0-2.1-.6-2.5-1.5M12 6.5V8M12 16v1.5" /></svg>
);
export const GearIcon = ({ className }: P) => (
  <svg {...s(className)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
);
export const BuildingIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M8 8h3M8 12h3M8 16h3M3 21h18" /></svg>
);
export const ShieldIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /></svg>
);
export const ChartIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3" /></svg>
);
export const SunIcon = ({ className }: P) => (
  <svg {...s(className)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
export const MoonIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" /></svg>
);
export const MenuIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
);
export const CloseIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const LogoutIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" /></svg>
);
export const ChevronIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="m8 10 4 4 4-4" /></svg>
);
export const ExternalIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
);
export const RefreshIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" /></svg>
);
export const SparkIcon = ({ className }: P) => (
  <svg {...s(className)}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" /></svg>
);
