"use client";

import type { FormEvent } from "react";
import { Row, Stat, Table } from "@/components/interschool/ui";
import type { Backfilled, GeoPreview, Period, Reconcile, Region } from "@/lib/api/league";
import { backfillSummary, BASIS_LABELS, DISAGREEMENT_LABELS, FLAG_LABELS, isoDay, periodLabel, SKIP_REASONS, type BackfillPreview } from "@/lib/league/text";

// The four cards of the Academic League setup page. They only show what they are given and call back; the page holds the state.
const text = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? "").trim();
const entries = (o: Record<string, number>) => Object.entries(o).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);

export function RegionsCard({ regions, busy, onRegion, onDistrict }: { regions: Region[]; busy: boolean; onRegion: (name: string) => void; onDistrict: (region: string, name: string) => void }) {
  return (
    <section className="qb-card" aria-labelledby="lg-regions">
      <h2 id="lg-regions">Regions and districts</h2>
      <p className="qb-muted qb-small">The list schools are grouped under for rankings in this market. Names are matched without regard to spacing or capital letters.</p>
      {regions.length === 0 ? <p className="qb-muted">None yet. Add one below, or create them from the school text in the next card.</p> : (
        <Table head={["Region", "Districts"]}>{regions.map((r) => <tr key={r.id}><td><strong>{r.name}</strong></td><td>{r.districts.length ? r.districts.map((d) => d.name).join(", ") : <span className="qb-muted">None</span>}</td></tr>)}</Table>
      )}
      <Row>
        <form onSubmit={(e) => { e.preventDefault(); const name = text(e, "region"); if (name) { onRegion(name); e.currentTarget.reset(); } }}>
          <Row><div className="qb-field"><label htmlFor="lg-region">New region</label><input id="lg-region" name="region" required minLength={2} maxLength={120} /></div><button type="submit" className="qb-btn" disabled={busy}>Add region</button></Row>
        </form>
        {regions.length > 0 && (
          <form onSubmit={(e) => { e.preventDefault(); const name = text(e, "district"), region = text(e, "region_id"); if (name && region) { onDistrict(region, name); e.currentTarget.reset(); } }}>
            <Row>
              <div className="qb-field"><label htmlFor="lg-district-region">Region</label><select id="lg-district-region" name="region_id" required>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
              <div className="qb-field"><label htmlFor="lg-district">New district</label><input id="lg-district" name="district" required minLength={2} maxLength={120} /></div>
              <button type="submit" className="qb-btn" disabled={busy}>Add district</button>
            </Row>
          </form>
        )}
      </Row>
    </section>
  );
}

export function MappingCard({ marketName, preview, confirmed, busy, onCheck, onConfirm, onApply }: {
  marketName: string; preview: GeoPreview | undefined; confirmed: boolean; busy: boolean; onCheck: () => void; onConfirm: (v: boolean) => void; onApply: () => void;
}) {
  return (
    <section className="qb-card" aria-labelledby="lg-map">
      <h2 id="lg-map">Link schools to regions and districts</h2>
      <p className="qb-muted qb-small">Schools carry their region and district as typed text. This creates the regions and districts from that text and links each school. A link an administrator set by hand is never changed.</p>
      <Row><button type="button" className="qb-btn" disabled={busy} onClick={onCheck}>Check what would be created</button></Row>
      {preview && (
        <>
          <Row><Stat label="Schools to link" value={preview.schools_to_map} /><Stat label="Schools with no region typed" value={preview.schools_without_region_text} /><Stat label="Regions found" value={preview.regions.length} /><Stat label="Districts found" value={preview.districts.length} /></Row>
          {preview.regions.length > 0 && (
            <Table head={["Region", "Schools", "Spellings typed", ""]}>{preview.regions.map((r) => <tr key={r.key}><td>{r.name}</td><td>{r.schools}</td><td>{r.spellings > 1 ? <strong>{r.spellings}</strong> : r.spellings}</td><td>{r.exists ? <span className="qb-muted">Already exists</span> : "Will be created"}</td></tr>)}</Table>
          )}
          {preview.regions.some((r) => r.spellings > 1) && <p className="qb-muted qb-small" role="note">Where several spellings were typed for one region they are joined into one, using the most common spelling.</p>}
          <p className="qb-card" role="note"><strong>Every one of these {preview.schools_to_map} schools will be linked to {marketName}.</strong> The school list does not record a market, so schools that belong to another market must be linked by hand first.</p>
          <label className="qb-check"><input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} /> I have read the list and want these schools linked to {marketName}</label>
          <Row><button type="button" className="qb-btn" disabled={busy || !confirmed || preview.schools_to_map === 0} onClick={onApply}>Create and link</button></Row>
        </>
      )}
    </section>
  );
}

export function PeriodsCard({ periods, busy, onCreate }: { periods: Period[]; busy: boolean; onCreate: (year: string, term: number, from: string, to: string) => void }) {
  return (
    <section className="qb-card" aria-labelledby="lg-periods">
      <h2 id="lg-periods">Academic years and terms</h2>
      <p className="qb-muted qb-small">Dates of each term in this market. Terms cannot overlap. They decide which term a learner’s enrolment started in.</p>
      {periods.length === 0 ? <p className="qb-muted">None yet.</p> : <Table head={["Term", "Starts", "Ends"]}>{periods.map((p) => <tr key={p.id}><td>{periodLabel(p)}</td><td>{isoDay(p.starts_on)}</td><td>{isoDay(p.ends_on)}</td></tr>)}</Table>}
      <form onSubmit={(e) => { e.preventDefault(); onCreate(text(e, "year"), Number(text(e, "term")), text(e, "from"), text(e, "to")); }}>
        <Row>
          <div className="qb-field"><label htmlFor="lg-year">Academic year</label><input id="lg-year" name="year" required pattern="[0-9]{4}(/[0-9]{4})?" placeholder="2026/2027" /></div>
          <div className="qb-field"><label htmlFor="lg-term">Term</label><select id="lg-term" name="term" defaultValue="1">{[1, 2, 3, 4].map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lg-from">Starts on</label><input id="lg-from" name="from" type="date" required /></div>
          <div className="qb-field"><label htmlFor="lg-to">Ends on</label><input id="lg-to" name="to" type="date" required /></div>
          <button type="submit" className="qb-btn" disabled={busy}>Add term</button>
        </Row>
      </form>
    </section>
  );
}

export function BackfillCard({ marketName, preview, result, reconcile, confirmed, busy, onCheck, onConfirm, onApply, onReconcile }: {
  marketName: string; preview: BackfillPreview | undefined; result: Backfilled | undefined; reconcile: Reconcile | undefined; confirmed: boolean; busy: boolean;
  onCheck: () => void; onConfirm: (v: boolean) => void; onApply: () => void; onReconcile: () => void;
}) {
  const skipped = preview ? entries(preview.skipped) : [];
  return (
    <section className="qb-card" aria-labelledby="lg-backfill">
      <h2 id="lg-backfill">Existing learners</h2>
      <p className="qb-muted qb-small">Gives each active student who has no enrolment one, from their school, class, level and history. These are marked “reconstructed” because the dates are worked out, not recorded. Link the schools first: the market comes from the school’s link.</p>
      <Row><button type="button" className="qb-btn" disabled={busy} onClick={onCheck}>Check what would be created</button><button type="button" className="qb-link-btn" disabled={busy} onClick={onReconcile}>Compare with student profiles</button></Row>
      {preview && (
        <>
          <Row><Stat label="Already enrolled" value={preview.already_enrolled} /><Stat label="Will be created in this market" value={preview.would_create} /><Stat label="With a school" value={preview.with_school} /><Stat label="With a class" value={preview.with_class} /></Row>
          <p role="status"><strong>{backfillSummary(preview)}</strong></p>
          {entries(preview.by_start_basis).length > 0 && <p className="qb-muted qb-small">Start dates come from: {entries(preview.by_start_basis).map(([k, n]) => `${BASIS_LABELS[k] ?? k} (${n})`).join("; ")}.</p>}
          {entries(preview.by_flag).length > 0 && <p className="qb-muted qb-small">Notes: {entries(preview.by_flag).map(([k, n]) => `${FLAG_LABELS[k] ?? k} (${n})`).join("; ")}.</p>}
          {skipped.length > 0 && (
            <Table head={["Left out", "Learners", "What to do"]}>{skipped.map(([k, n]) => <tr key={k}><td>{SKIP_REASONS[k]?.label ?? k}</td><td>{n}</td><td className="qb-muted">{SKIP_REASONS[k]?.help ?? ""}</td></tr>)}</Table>
          )}
          <label className="qb-check"><input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} /> I have read the counts and want these enrolments created for {marketName}</label>
          <Row><button type="button" className="qb-btn" disabled={busy || !confirmed || preview.would_create === 0} onClick={onApply}>Create up to 500 enrolments</button></Row>
        </>
      )}
      {result && <p role="status">Created {result.created}. {result.remaining > 0 ? `${result.remaining} still to do: run it again.` : "None left to create."}</p>}
      {reconcile && (
        <div>
          <h3>Compared with student profiles</h3>
          <p className="qb-muted qb-small">{reconcile.current_enrolments} current enrolment{reconcile.current_enrolments === 1 ? "" : "s"} in this market.</p>
          {entries(reconcile.counts).length === 0 ? <p>No differences.</p> : (
            <Table head={["Difference", "Learners", "Meaning"]}>{entries(reconcile.counts).map(([k, n]) => <tr key={k}><td>{DISAGREEMENT_LABELS[k]?.label ?? k}</td><td>{n}</td><td className="qb-muted">{DISAGREEMENT_LABELS[k]?.help ?? ""}</td></tr>)}</Table>
          )}
        </div>
      )}
    </section>
  );
}
