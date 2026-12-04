import type { ReactNode } from "react";

/**
 * Standardized lucide-react icon sizes across QuizBox:
 * - sm (14px): inline metadata, pills, compact badges
 * - md (16px): button icons, action links
 * - lg (18px): section headers, primary action buttons
 * - xl (20px): page headers, empty state icons
 */
export const ICON_SIZES = {
  sm: 14,
  md: 16,
  lg: 18,
  xl: 20,
} as const;

export type QbPillTone = "neutral" | "success" | "warning" | "danger" | "info";

export function QbPill({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: QbPillTone;
  className?: string;
}) {
  const toneClass = tone === "neutral" ? "" : tone;
  return <span className={`qb-pill ${toneClass} ${className}`.trim()}>{children}</span>;
}

export function QbPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="qb-page-head">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions ? <div className="qb-actions">{actions}</div> : null}
    </div>
  );
}

export function QbSectionTitle({
  icon,
  children,
}: {
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <h2 style={{ display: "flex", alignItems: "center", gap: "0.45rem", marginTop: 0 }}>
      {icon}
      <span>{children}</span>
    </h2>
  );
}

export function QbEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="qb-empty">
      <strong>{title}</strong>
      {description ? <span>{description}</span> : null}
      {action ? <div style={{ marginTop: "0.5rem" }}>{action}</div> : null}
    </div>
  );
}
