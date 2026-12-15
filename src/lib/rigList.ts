/* Rig list helpers shared by the Rig List page and the confirmed-event drawer.

   The API sends, per event item:
     rig_notes        equipment rig note (live) + this event's own extra lines
     rig_notes_event  this event's own extra lines only (null if none)
   (see Backend src/utils/rigNotes.js). Lines are newline- or <br>-separated
   and may carry inline HTML from the legacy data. */

export interface RigLine {
  html: string;
  /** Added on this event only, not part of the equipment's rig note. */
  event: boolean;
}

export interface RigPrintItem {
  id: string | number;
  /** Item name (may contain inline HTML from legacy data). */
  name: string;
  qty: number;
  lines: RigLine[];
  /** The item's own notes (the pencil "Notes"), HTML allowed. */
  notes: string | null;
}

export interface RigPackageLike {
  id?: string | number | null;
  package_type_id?: number | string | bigint | null;
  quantity?: number | string | null;
  notes?: string | null;
  rig_notes?: string | null;
  rig_notes_event?: string | null;
  package_name?: string | null;
  name?: string | null;
  equipment?: { name?: string | null; rig_notes?: string | null } | null;
}

export const stripTag = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export const splitLines = (s?: string | null) =>
  String(s ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => stripTag(l));

export const itemName = (p: RigPackageLike) =>
  p.equipment?.name || p.package_name || p.name || "Item";

/** Checklist lines for one item, minus any line that only repeats its name. */
export function rigLinesFor(p: RigPackageLike): RigLine[] {
  const name = stripTag(itemName(p));
  const eventSet = new Set(splitLines(p.rig_notes_event).map(stripTag));
  const raw = p.rig_notes ?? p.equipment?.rig_notes ?? "";
  return splitLines(raw)
    .filter((l) => stripTag(l) !== name)
    .map((html) => ({ html, event: eventSet.has(stripTag(html)) }));
}

/** Every Basics (1) and Extras (2) item, Basics first, for the printed sheet. */
export function buildRigPrintItems(packages: RigPackageLike[] = []): RigPrintItem[] {
  return packages
    .filter((p) => {
      const t = Number(p.package_type_id ?? 1);
      return t === 1 || t === 2;
    })
    .slice()
    .sort((a, b) => Number(a.package_type_id ?? 1) - Number(b.package_type_id ?? 1))
    .map((p, i) => ({
      id: p.id ?? i,
      name: itemName(p),
      qty: Number(p.quantity) || 1,
      lines: rigLinesFor(p),
      notes: p.notes?.trim() ? p.notes : null,
    }));
}

/** "18:00" from "18:00:00", an ISO datetime, or "18:00". */
export function formatRigTime(t?: string | null): string {
  if (!t || t === "N/A") return t || "";
  const m = /T(\d{2}):(\d{2})/.exec(t) || /^(\d{1,2}):(\d{2})/.exec(t);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : t;
}

export interface RigEventLike {
  id?: string | number | null;
  date?: string | null;
  dj_package_name?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  access_time?: string | null;
  rigList_event_notes?: string | null;
  extra_data_rigList?: string | null;
  venues?: { venue?: string | null } | null;
  users_events_user_idTousers?: { name?: string | null } | null;
  users_events_dj_idTousers?: { name?: string | null } | null;
}

/** Header fields for the printed rig list. `notes` overrides the saved
    event notes (the Rig List page prints what's typed, saved or not). */
export function rigPrintEventFrom(ev: RigEventLike | null | undefined, notes?: string | null) {
  let van: string | null = null;
  let crew: string | null = null;
  try {
    const extra = ev?.extra_data_rigList ? JSON.parse(ev.extra_data_rigList) : null;
    van = extra?.van || null;
    crew = extra?.crew || null;
  } catch {
    // Malformed legacy JSON: print without van/crew rather than fail.
  }
  const start = formatRigTime(ev?.start_time);
  const end = formatRigTime(ev?.end_time);
  return {
    packageName: ev?.dj_package_name || null,
    date: ev?.date || null,
    eventId: ev?.id ?? null,
    client: ev?.users_events_user_idTousers?.name || null,
    venue: ev?.venues?.venue || null,
    dj: ev?.users_events_dj_idTousers?.name || null,
    time: start && end ? `${start} – ${end}` : start || end || null,
    accessTime: formatRigTime(ev?.access_time) || null,
    van,
    crew,
    notes: notes ?? ev?.rigList_event_notes ?? null,
  };
}
