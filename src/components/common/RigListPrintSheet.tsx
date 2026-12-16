"use client";

/* Printed rig list, shared by the Rig List page and the confirmed-event
   drawer so both print the same sheet.

   Layout follows the client's "Option 7 — Executive Sidebar" design:
   landscape A4, a sidebar on the left (event box, event details, event notes,
   sign-off lines) and the items in three columns on the right, each item
   once with its checklist underneath.

   Rendered into a portal with id="print-section" and printed through
   `useScopedPrint` — see the #print-section / .print-scoped rules in
   globals.css. The sheet sets its own @page (landscape, slim margins) while
   it is mounted, and asks the browser to keep its background colours so the
   dark event box and sidebar print even with "background graphics" off. */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import dayjs from "dayjs";
import type { RigPrintItem } from "@/src/lib/rigList";

export interface RigPrintEvent {
  packageName?: string | null;
  date?: string | null;
  eventId?: string | number | null;
  client?: string | null;
  venue?: string | null;
  dj?: string | null;
  time?: string | null;
  accessTime?: string | null;
  van?: string | null;
  crew?: string | null;
  notes?: string | null;
  company?: string | null;
}

// Colours taken from the client's design.
const INK = "#202c32";
const MUTED = "#56656b";
const TEAL = "#285362";
const NAVY = "#233d49";
const PALE = "#dbe9ed";
const SIDEBAR = "#f3f6f7";
const RULE = "#c3d0d3";

const FONT = 'Inter, "Helvetica Neue", Arial, Helvetica, sans-serif';
const ITALIC_FONT = '"IBM Plex Sans", Inter, "Helvetica Neue", Arial, sans-serif';

const PAGE_CSS = `
@media print {
  @page { size: A4 landscape; margin: 9mm 10mm; }
  #print-section, #print-section * {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}`;

function Box() {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-[1.5px]"
      style={{ width: 8.5, height: 8.5, border: `1px solid ${MUTED}`, transform: "translateY(1px)" }}
    />
  );
}

function Field({ label, value }: { label: string; value?: string | number | null }) {
  const shown = value || value === 0 ? value : "–";
  return (
    <div className="min-w-0">
      <div className="text-[6pt] font-bold uppercase tracking-[.06em]" style={{ color: MUTED }}>
        {label}
      </div>
      <div className="text-[9pt] font-bold leading-tight break-words">{shown}</div>
    </div>
  );
}

function SideHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[8.5pt] font-bold uppercase tracking-[.04em] mb-1.5" style={{ color: TEAL }}>
      {children}
    </div>
  );
}

export default function RigListPrintSheet({
  event,
  items,
}: {
  event: RigPrintEvent;
  items: RigPrintItem[];
}) {
  const company = event.company || "USR Music";
  const notesLines = (event.notes || "").trim();

  return createPortal(
    <div id="print-section" style={{ color: INK, fontFamily: FONT }}>
      <style>{PAGE_CSS}</style>

      {/* Title row */}
      <div
        className="flex justify-between items-end pb-1.5 mb-2.5"
        style={{ borderBottom: `1px solid ${RULE}` }}
      >
        <div>
          <div className="text-[9pt] font-bold uppercase tracking-[.02em]" style={{ color: NAVY }}>
            {company}
          </div>
          <div className="text-[22pt] font-bold leading-none tracking-[-.01em]">Rig checklist</div>
        </div>
        <div className="text-[8.5pt]" style={{ color: MUTED }}>
          Tick each box as loaded
        </div>
      </div>

      <div className="grid gap-x-[7mm]" style={{ gridTemplateColumns: "50mm 1fr" }}>
        {/* Sidebar */}
        <aside
          className="rounded-md overflow-hidden flex flex-col break-inside-avoid"
          style={{ background: SIDEBAR, minHeight: "158mm" }}
        >
          <div className="px-3 py-2.5 rounded-md" style={{ background: NAVY, color: "#fff" }}>
            {event.eventId != null && (
              <div className="text-[8pt] font-bold uppercase tracking-[.04em]" style={{ color: PALE }}>
                Event #{event.eventId}
              </div>
            )}
            {event.date && (
              <div className="text-[13pt] font-bold leading-tight mt-0.5">
                {dayjs(event.date).format("ddd D MMM YYYY")}
              </div>
            )}
            {event.packageName && (
              <div className="text-[7pt] uppercase tracking-[.04em] mt-0.5" style={{ color: PALE }}>
                {event.packageName}
              </div>
            )}
          </div>

          <div className="px-3 pt-2.5 flex flex-col flex-1">
            <SideHeading>Event details</SideHeading>
            <div className="space-y-1.5">
              <Field label="Client" value={event.client} />
              <Field label="Venue" value={event.venue} />
              <Field label="Event time" value={event.time} />
              <Field label="Access time" value={event.accessTime} />
              <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                <Field label="DJ" value={event.dj} />
                <Field label="Items" value={items.length} />
                <Field label="Van" value={event.van} />
                <Field label="Crew" value={event.crew} />
              </div>
            </div>

            <div className="mt-2.5 pt-2" style={{ borderTop: `1px solid ${RULE}` }}>
              <SideHeading>Event notes</SideHeading>
              {notesLines && (
                <p className="text-[8pt] leading-snug whitespace-pre-line mb-1">{notesLines}</p>
              )}
              {/* Ruled space for handwritten notes. */}
              {Array.from({ length: notesLines ? 2 : 5 }).map((_, i) => (
                <div key={i} className="h-[6.5mm]" style={{ borderBottom: `1px solid ${RULE}` }} />
              ))}
            </div>

            <div className="mt-auto pt-3 pb-3 space-y-3">
              {["Packed by", "Checked by", "Returned & checked"].map((t) => (
                <div key={t} className="text-[7.5pt] font-bold pb-3" style={{ color: MUTED, borderBottom: `1px solid ${INK}` }}>
                  {t}
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Items in three columns */}
        <main className="min-w-0">
          {items.length ? (
            <div className="columns-3 gap-[6mm]">
              {items.map((it) => (
                <div
                  key={it.id}
                  className="break-inside-avoid pt-1 pb-1.5"
                  style={{ borderTop: `1px solid ${RULE}` }}
                >
                  <div className="text-[9pt] font-bold leading-snug">
                    {it.qty}× <span dangerouslySetInnerHTML={{ __html: it.name }} />
                  </div>
                  {it.notes && (
                    <p
                      className="text-[8pt] italic leading-snug whitespace-pre-line mt-0.5"
                      style={{ color: MUTED, fontFamily: ITALIC_FONT }}
                      dangerouslySetInnerHTML={{ __html: it.notes }}
                    />
                  )}
                  {it.lines.length > 0 && (
                    <ul className="mt-0.5 list-none">
                      {it.lines.map((l, i) => (
                        <li
                          key={i}
                          className={`flex gap-1.5 items-baseline text-[8.5pt] leading-snug ${l.event ? "font-bold" : ""}`}
                          style={l.event ? { color: TEAL } : undefined}
                        >
                          <Box />
                          <span>
                            <span dangerouslySetInnerHTML={{ __html: l.html }} />
                            {l.event && <span className="ml-1 text-[7pt] tracking-[.04em]">THIS EVENT</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[9pt] italic">No items</p>
          )}
        </main>
      </div>

      <div
        className="flex justify-between mt-3 pt-1.5 text-[7pt]"
        style={{ color: MUTED, borderTop: `1px solid ${RULE}` }}
      >
        <span>
          {[company, "Rig list", event.eventId != null ? `Event #${event.eventId}` : null]
            .filter(Boolean)
            .join("  |  ")}
        </span>
        <span>Printed {dayjs().format("DD/MM/YYYY HH:mm")}</span>
      </div>
    </div>,
    document.body,
  );
}

/* Print the sheet: mount it, scope printing to it, print, then unmount on
   afterprint. window.print() reads the DOM synchronously, so it fires from an
   effect after the sheet is in the DOM. */
export function useScopedPrint() {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!printing) return;
    document.body.classList.add("print-scoped");
    const done = () => {
      document.body.classList.remove("print-scoped");
      window.removeEventListener("afterprint", done);
      setPrinting(false);
    };
    window.addEventListener("afterprint", done);
    window.print();
    return () => {
      document.body.classList.remove("print-scoped");
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);

  return { printing, print: () => setPrinting(true) };
}
