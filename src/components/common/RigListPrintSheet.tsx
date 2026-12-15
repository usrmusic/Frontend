"use client";

/* Printed rig list, shared by the Rig List page and the confirmed-event
   drawer so both print the same one-page sheet.

   Rendered into a portal with id="print-section" and printed through
   `useScopedPrint` — see the #print-section / .print-scoped rules in
   globals.css. Black text and hairlines only, so it prints correctly with
   "background graphics" switched off. Each item appears once with its
   checklist underneath, in two columns, which keeps a typical event to a
   single A4 page. */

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

const GREEN = "#719984";

function Box({ small = false }: { small?: boolean }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-[2px]"
      style={{
        width: small ? 7 : 9,
        height: small ? 7 : 9,
        border: `${small ? 1 : 1.2}px solid ${small ? "#555" : "#1f2328"}`,
        transform: "translateY(1px)",
      }}
    />
  );
}

function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div
      className="flex items-center gap-2 text-[8pt] font-bold uppercase tracking-[.08em] mb-1.5 mt-0.5"
      style={{ color: GREEN }}
    >
      {children}
      {hint && (
        <span className="font-medium normal-case tracking-normal text-gray-500">{hint}</span>
      )}
      <span className="flex-1 border-t border-[#d9dcd7]" />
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
  const info: Array<[string, string | number | null | undefined]> = [
    ["Client", event.client],
    ["Venue", event.venue],
    ["DJ", event.dj],
    ["Event time", event.time],
    ["Access time", event.accessTime],
    ["Van", event.van],
    ["Crew", event.crew],
    ["Items", items.length],
  ];

  return createPortal(
    <div id="print-section" className="text-[#1f2328] text-[9.5pt] leading-[1.35]">
      <div
        className="flex justify-between items-end pb-1.5"
        style={{ borderBottom: `2.5px solid ${GREEN}` }}
      >
        <div>
          {event.packageName && (
            <div
              className="text-[9pt] font-medium uppercase tracking-[.08em] mb-1"
              style={{ color: GREEN }}
            >
              {event.packageName}
            </div>
          )}
          <div className="text-[20pt] font-bold leading-none tracking-[.02em]">Rig List</div>
        </div>
        <div className="text-right">
          {event.date && (
            <div className="text-[15pt] font-bold leading-tight">
              {dayjs(event.date).format("ddd D MMM YYYY")}
            </div>
          )}
          {event.eventId != null && (
            <div className="text-[9pt] text-gray-500">Event #{event.eventId}</div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-x-3.5 gap-y-1.5 my-2 px-2.5 py-1.5 border border-[#d9dcd7] rounded-md">
        {info.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <div className="text-[7pt] font-semibold uppercase tracking-[.06em] text-gray-500">
              {label}
            </div>
            <div className="text-[9.5pt] font-semibold">{value || value === 0 ? value : "–"}</div>
          </div>
        ))}
      </div>

      <Label hint="tick as loaded">Equipment &amp; rig checklist</Label>
      {items.length ? (
        <div className="columns-2 gap-[9mm]">
          {items.map((it) => (
            <div
              key={it.id}
              className="break-inside-avoid pt-1 pb-1.5 border-b border-[#d9dcd7]"
            >
              <div className="flex gap-1.5 items-baseline text-[9.5pt] font-bold">
                <Box />
                <span className="shrink-0 min-w-[22px]" style={{ color: GREEN }}>
                  {it.qty}×
                </span>
                <span dangerouslySetInnerHTML={{ __html: it.name }} />
              </div>
              {it.lines.length > 0 && (
                <ul className="mt-0.5 pl-7 list-none">
                  {it.lines.map((l, i) => (
                    <li
                      key={i}
                      className={`flex gap-1.5 items-baseline text-[8.5pt] ${l.event ? "font-semibold" : ""}`}
                    >
                      <Box small />
                      <span dangerouslySetInnerHTML={{ __html: l.html }} />
                      {l.event && (
                        <span
                          className="text-[6.5pt] font-bold rounded-[3px] px-[3px] tracking-[.04em] whitespace-nowrap"
                          style={{ color: GREEN, border: `1px solid ${GREEN}` }}
                        >
                          THIS EVENT
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {it.notes && (
                <p
                  className="mt-0.5 ml-7 text-[8pt] italic text-[#444] whitespace-pre-line"
                  dangerouslySetInnerHTML={{ __html: it.notes }}
                />
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[9pt] italic">No items</p>
      )}

      <div className="mt-2.5">
        <Label>Event notes</Label>
      </div>
      <div className="border border-[#d9dcd7] rounded-md px-2.5 py-1.5 text-[9pt] whitespace-pre-line min-h-[22mm]">
        {event.notes || ""}
      </div>

      <div className="grid grid-cols-3 gap-3.5 mt-2.5 text-[8.5pt] break-inside-avoid">
        {["Packed by", "Checked by", "Returned & checked"].map((t) => (
          <div key={t} className="border-t border-[#1f2328] pt-[3px] text-gray-500">
            {t}
          </div>
        ))}
      </div>

      <div className="flex justify-between mt-3 text-[7.5pt] text-gray-500">
        <span>{[event.company, "Rig list"].filter(Boolean).join(" · ")}</span>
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
