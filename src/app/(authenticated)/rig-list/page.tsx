"use client";
import Button from "@/src/components/Button";
import MobileMenuButton from "@/src/components/common/MobileMenuButton";
import BackLink from "@/src/components/common/BackLink";
import { Printer, Save, SquareCheckBig } from "lucide-react";
import { Checkbox, Select, Spin } from "antd";
import { useRigListEventsDropdown } from "@/src/api/dropdown";
import dayjs from "dayjs";
import { useState, useEffect } from "react";
import { useGetRigList, useSaveRigNotes } from "@/src/api/riglist";
import { toast } from "react-toastify";
import useRole from "@/src/hooks/useRole";
import AccessDenied from "@/src/components/common/AccessDenied";
import Card from "@/src/components/Card";
import RigListPrintSheet, { useScopedPrint } from "@/src/components/common/RigListPrintSheet";
import { buildRigPrintItems, formatRigTime, rigPrintEventFrom } from "@/src/lib/rigList";

const Page = () => {
  const { isClient } = useRole();
  const [eventId, setEventId] = useState("");
  const [note, setNote] = useState("");
  // Staff only see events they're the DJ for by default — this lets them opt
  // into seeing every confirmed event, matching the "Show cancelled events"
  // checkbox on Confirmed Events. No effect for Admin, who already sees all.
  const [showAll, setShowAll] = useState(false);
  const { data: eventsDropdown } = useRigListEventsDropdown(showAll);
  const { data: rigNotesData, isLoading } = useGetRigList(eventId);
  const { mutate: saveRigNotesMutation } = useSaveRigNotes();
  const rigPrint = useScopedPrint();

  useEffect(() => {
    if (rigNotesData?.event?.rigList_event_notes) {
      setNote(rigNotesData.event.rigList_event_notes);
    } else {
      setNote("");
    }
  }, [rigNotesData]);

  const eventsptions = eventsDropdown?.data.map((item: any) => ({
    label: `${dayjs(item.date).format("DD/MM/YYYY")} - ${item.venues?.venue} (${item.users_events_user_idTousers?.name})`,
    value: String(item.id),
  }));

  // Preselect the first (soonest) event so the page opens with a real rig list
  // instead of an empty shell that looks broken until you touch the dropdown.
  // Only fires while nothing is selected, so it never fights a user's choice.
  useEffect(() => {
    if (eventId) return;
    const first = eventsDropdown?.data?.[0];
    if (first) setEventId(String(first.id));
  }, [eventsDropdown, eventId]);

  const handleSave = () => {
    saveRigNotesMutation(
      { id: eventId, note },
      {
        onSuccess: () => toast.success("Notes Saved Successfully"),
      },
    );
  };

  const event = rigNotesData?.event;

  // Rig list is never a Client-facing feature — matches the legacy Laravel
  // CRM, which hides its rig-list widget specifically for role_id 4 on top
  // of the "rig list" permission gate.
  if (isClient) {
    return (
      <AccessDenied message="Rig list isn't available for client accounts." />
    );
  }

  const formatTime = (t?: string) => {
    if (!t) return "";
    if (t.includes("T")) return dayjs(t).format("HH:mm");
    return dayjs(`2000-01-01T${t}`).format("HH:mm");
  };

  return (
    <div className="space-y-4 mt-4">
      {/* Unlike most page headers, this one was stacking below `sm` (640px)
          for no reason — title + two short buttons ("Rig List", "Save",
          "Print") only need ~290px total, which is comfortably under, e.g.,
          375px's ~335px of usable width after the app shell's own padding.
          `sm:flex-row` was copied from other headers that genuinely need it
          (longer titles, 4+ buttons) without checking whether THIS row
          actually did. It's `flex-wrap` here instead of a breakpoint swap —
          not a specific pixel threshold to tune, just "stay one row, and only
          break if a screen is ever too narrow to avoid it" (roughly sub-300px,
          narrower than any real device this app targets).

          The phone ☰ added to this row since pushed Save/Print onto a second
          line, so it no longer wraps: gaps tighten on a phone and the title
          truncates if a screen is ever too narrow, keeping ☰ ← Rig List
          Save Print on one row as in the mobile design. */}
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <MobileMenuButton />
          <BackLink />
          <h2 className="themeH1 truncate">Rig List</h2>
        </div>
        {/* Narrowest phones (<380px) drop the button icons so "Rig List" isn't cut. */}
        <div className="flex gap-2 sm:gap-3 shrink-0 max-[379px]:[&_.ant-btn-icon]:hidden!">
          <Button
            type="primary"
            icon={<Save size={14} />}
            disabled={!eventId}
            onClick={handleSave}
            className="max-sm:h-8! max-sm:px-3!"
          >
            Save
          </Button>
          <Button
            icon={<Printer size={14} />}
            disabled={!event}
            onClick={rigPrint.print}
            className="max-sm:h-8! max-sm:px-3!"
          >
            Print
          </Button>
        </div>
      </div>

      {/* Event selector — plain white filter bar, matching Completed Events'
          filter row rather than a colored primary bar. */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <div className="sm:col-span-2 space-y-2">
          <Select
            value={eventId ? eventId : undefined}
            className="w-full bg-white rounded-lg"
            placeholder="Select event"
            options={eventsptions}
            onChange={(value) => setEventId(value || "")}
            allowClear
          />
          <div>
            <Checkbox checked={showAll} onChange={(e) => setShowAll(e.target.checked)}>
              Show all
            </Checkbox>
          </div>
        </div>
      </div>

      {/* Plain section title under the dropdown, matching the confirmed-events
          drawer's "Rig List" label rather than a second colored header bar. */}
      {/* <p className="text-sm font-semibold text-gray-900">Rig List</p> */}

      {/* Two independent cards instead of one card split by a divider —
          gap-4 matches the app's standard two-column card spacing (see
          dashboard's grid grid-cols-12 gap-4). */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {/* LEFT — Rig list */}
        <Card variant="white" className="rounded-2xl shadow-sm overflow-hidden p-5 min-h-[200px]">
            {isLoading ? (
              <div className="flex justify-center py-8"><Spin /></div>
            ) : rigNotesData?.packages?.filter((pkg: any) => pkg.rig_notes || pkg.equipment?.rig_notes).length > 0 ? (
              <div className="space-y-4">
                {rigNotesData.packages
                  .filter((pkg: any) => pkg.rig_notes || pkg.equipment?.rig_notes)
                  .map((pkg: any, idx: number) => {
                    // Title is always the equipment name — the notes text
                    // (event-specific rig_notes, or equipment's own default)
                    // is content underneath it, never a stand-in title. This
                    // used to swap in the first line of custom notes as the
                    // title, which lost the actual item name whenever staff
                    // added their own rig notes.
                    const equipmentName = pkg.equipment?.name || "Equipment";
                    // "10x Equipment Name" when more than one is booked;
                    // just the name at qty 1 — matches Laravel.
                    const qty = Number(pkg.quantity) || 1;
                    const title = qty > 1 ? `${qty}x ${equipmentName}` : equipmentName;
                    // Matches Laravel exactly (complete_events.js's rig-list
                    // render loop): an equipment item with NO rig_notes set,
                    // neither on this event nor on the catalog record, is
                    // omitted from the Rig List entirely — not just its
                    // sub-checklist. A quick-added custom item with no notes
                    // field simply won't appear until it's given rig_notes.
                    const rawNotes = pkg.rig_notes || pkg.equipment?.rig_notes || "";
                    // replace <br> tags with newlines before splitting so they don't render as text
                    // Some equipment rows have rig_notes seeded to literally
                    // just repeat the item's own name (e.g. "Wireless
                    // Microphone" -> rig_notes "Wireless Microphone"), which
                    // rendered as the exact same text twice: once as the
                    // title, once as the only checklist line under it.
                    // Dropping a line that's just the name isn't losing real
                    // instructions — there weren't any beyond the name.
                    const normalize = (s: string) =>
                      s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().toLowerCase();
                    const normalizedName = normalize(equipmentName);
                    const items = rawNotes
                      .replace(/<br\s*\/?>/gi, "\n")
                      .replace(/\r\n|\n|\r/g, "\n")
                      .split("\n")
                      .map((l: string) => l.trim())
                      .filter(Boolean)
                      .filter((l: string) => normalize(l) !== normalizedName);

                    return (
                      <div key={idx} className="space-y-1.5 pb-3 last:border-0 last:pb-0">
                        {/* Section title — same style as enquiry page rig list */}
                        <div className="flex items-center gap-2">
                          <SquareCheckBig size={14} className="text-primary shrink-0" />
                          {/* Equipment names/notes are stored with inline HTML
                              (e.g. "<b>SCREEN...</b>", "&amp;") from the old
                              Laravel data — rendering as plain text left the
                              raw tags/entities visible instead of formatted
                              text. Same fix already applied to rig_notes in
                              EventPaymentDrawer. */}
                          <p
                            className="font-semibold text-sm text-gray-900"
                            dangerouslySetInnerHTML={{ __html: title }}
                          />
                        </div>
                        {/* Checkbox items */}
                        {items.length > 0 && (
                          <ul className="pl-5 space-y-1.5 mt-1">
                            {items.map((line: string, i: number) => (
                              <li key={i} className="flex items-center gap-2 text-sm text-gray-700">
                                <input
                                  type="checkbox"
                                  className="size-3.5 shrink-0"
                                  style={{ accentColor: "#719984" }}
                                />
                                <span dangerouslySetInnerHTML={{ __html: line }} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No rig notes available.</p>
            )}
        </Card>

        {/* RIGHT — Event notes */}
        <Card variant="white" className="rounded-2xl shadow-sm overflow-hidden p-0 flex flex-col">
            {/* Event info block — shown at top when event is loaded */}
            {event && (
              <div className="px-5 pt-5 shrink-0 flex">
                {/* Compact "bubble" pinned to the top-left rather than a
                    full-width block: the details are short labels, so
                    stretching them across the card left large gaps and
                    squeezed the notes area. Two columns (Venue | Date,
                    DJ | Time) keep it short on a phone too. */}
                <div className="mr-auto w-full sm:max-w-[360px] rounded-xl bg-secondary-200/50 border border-secondary-200 px-4 py-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {event.venues?.venue && (
                    <div>
                      <p className="text-xs text-gray-400 mb-0.5">Venue</p>
                      <p className="font-medium text-gray-900 text-sm">{event.venues.venue}</p>
                    </div>
                  )}
                  {event.date && (
                    <div>
                      <p className="text-xs text-gray-400 mb-0.5">Date</p>
                      <p className="font-medium text-gray-900 text-sm">{dayjs(event.date).format("DD/MM/YYYY")}</p>
                    </div>
                  )}
                  {event.users_events_dj_idTousers?.name && (
                    <div>
                      <p className="text-xs text-gray-400 mb-0.5">DJ</p>
                      <p className="font-medium text-gray-900 text-sm">{event.users_events_dj_idTousers.name}</p>
                    </div>
                  )}
                  {(event.start_time || event.end_time) && (
                    <div>
                      <p className="text-xs text-gray-400 mb-0.5">Time</p>
                      <p className="font-medium text-gray-900 text-sm">
                        {formatTime(event.start_time)} – {formatTime(event.end_time)}
                      </p>
                    </div>
                  )}
                  {event.access_time && (
                    <div>
                      <p className="text-xs text-gray-400 mb-0.5">Access Time</p>
                      <p className="font-medium text-gray-900 text-sm">
                        {/* Free text like "Saturday early hours at 2am" is shown as typed;
                            only real times are reformatted. */}
                        {formatRigTime(event.access_time)}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Notes textarea — inline style overrides the global textarea{background} rule */}
            <textarea
              name="notes"
              id="notes"
              placeholder="Add Notes"
              // Taller floor than before (200px): the details block no longer
              // spans the full width, so the reclaimed space goes to notes,
              // which is what this panel is actually for.
              className="flex-1 w-full resize-none px-5 py-4 outline-none text-sm text-gray-700 placeholder:text-gray-400 min-h-[320px]"
              style={{ backgroundColor: "#fff" }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
        </Card>

      </div>

      {/* Printed rig list — same one-page sheet as the confirmed-event drawer.
          Event notes print as currently typed, saved or not. */}
      {rigPrint.printing && event && (
        <RigListPrintSheet
          event={rigPrintEventFrom(event, note)}
          items={buildRigPrintItems(rigNotesData?.packages ?? [])}
        />
      )}
    </div>
  );
};

export default Page;
