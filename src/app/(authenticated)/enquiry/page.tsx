"use client";
import Button from "@/src/components/Button";
import Card from "@/src/components/Card";
import Input from "@/src/components/Input";
import MobileMenuButton from "@/src/components/common/MobileMenuButton";
import BackLink from "@/src/components/common/BackLink";
import { PlusIcon, Save, ChevronDown, ChevronUp, Printer, SquareCheckBig, X, Send, MoreVertical, Plus } from "lucide-react";
import { MobileMoreButton } from "@/src/components/common/MobileActionsMenu";
import { useEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { Modal, Select as AntSelect, ConfigProvider, DatePicker, Spin } from "antd";
import { Formik, Form, Field, FormikProps } from "formik";
import type { FieldProps } from "formik";
import * as Yup from "yup";
import {
  useClientDropdown,
  useDjDropdown,
  useVenueDropdown,
  useSupplierDropdown,
} from "@/src/api/dropdown";
import { useAddEquipment } from "@/src/api/usersApi";
import {
  usePackageData,
  useSingleClient,
  useCreateEnquiry,
  useGetEnquiry,
  useUpdateEnquiry,
  fetchEmailTemplate,
} from "@/src/api/enquiry";
import SendBrochureModal from "../open-enquiry/SendBrochure";
import useRole from "@/src/hooks/useRole";
import dayjs from "dayjs";
import { parseTimeTo24 } from "@/src/utils/timeConverter";

type EnquiryFormValues = {
  name: string;
  address: string;
  email: string;
  number: string;
  venue: string;
  eventDate: string;
  endTime: string;
  startTime: string;
  dj: { id: string | number; name: string };
  eventType: string;
  depositAmount: string | number;
  notes: string;
  tellMeMore: string;
};

interface PackageParams {
  staff: number | null;
  package_name: string;
  event_date: string;
}

interface EquipmentItem {
  id?: number | string | null;
  name?: string | null;
  sell_price?: number | null;
  cost_price?: number | null;
  rig_notes?: string | null;
  // Total stock owned, and whether the overbooking check applies to this
  // item at all — matches Laravel's equipment.quantity / is_availabilty_check.
  quantity?: number | null;
  is_availabilty_check?: boolean | null;
  // How much of this item is already booked by OTHER open/confirmed events on
  // the currently-selected event date, computed once server-side alongside
  // the rest of this payload — lets the qty inputs flag overbooking instantly
  // as the staff member types, with no per-keystroke network round trip.
  booked_quantity?: number | null;
}

interface PackageUserEquipment {
  id?: number | string | null;
  equipment_id?: number | string | null;
  quantity?: number | null;
  equipment?: EquipmentItem | null;
}

interface ExtraItem {
  id?: number | string | null;
  name?: string | null;
  sell_price?: number | null;
  cost_price?: number | null;
  quantity?: number | null;
  rig_notes?: string | null;
  notes?: string | null;
  is_availabilty_check?: boolean | null;
  // Same as EquipmentItem.booked_quantity above.
  booked_quantity?: number | null;
}

interface CustomExtra {
  tempId: string;
  equipment_id: number;
  name: string;
  sell_price: number;
  cost_price: number;
  quantity: number;
  notes: string;
  rig_notes: string;
  selected?: boolean;
}

type CardsOpen = {
  enquiryDetails: boolean;
  rigList: boolean;
  startingPackage: boolean;
  extras: boolean;
};

const EVENT_TYPES = ["Wedding Reception", "Destination Wedding", "Corporate", "Jago/Sangeet", "Other"];

const validationSchema = Yup.object({
  name: Yup.string()
    .max(100, "Name must be at most 100 characters")
    .required("Name is required"),
  address: Yup.string()
    .max(200, "Address must be at most 200 characters"),
  email: Yup.string()
    .email("Invalid email address")
    .max(100, "Email must be at most 100 characters")
    .required("Email is required"),
  number: Yup.string()
    .matches(/^[0-9\s\-\+\(\)]*$/, "Invalid phone number")
    .max(20, "Number must be at most 20 characters")
    .required("Number is required"),
  // Not required — staff may not know the venue yet at enquiry stage
  // (matches Laravel, which never requires venue on this form either).
  venue: Yup.string().max(100, "Venue must be at most 100 characters"),
  eventDate: Yup.date().required("Event date is required"),
  // Must be readable as a time (7pm, 7:30pm, 3.30, 19:30…) — otherwise say
  // so here instead of the save failing on the server with raw text.
  endTime: Yup.string().test("time", "End time not recognised, e.g. 7pm, 7:30pm or 19:30", (v) =>
    !v || /^\d{2}:\d{2}$/.test(parseTimeTo24(v)),
  ),
  startTime: Yup.string().test("time", "Start time not recognised, e.g. 7pm, 7:30pm or 19:30", (v) =>
    !v || /^\d{2}:\d{2}$/.test(parseTimeTo24(v)),
  ),
  dj: Yup.object()
    .shape({ id: Yup.mixed(), name: Yup.string().max(100, "DJ name must be at most 100 characters") })
    .nullable(),
  eventType: Yup.string(),
  depositAmount: Yup.number().min(0, "Deposit cannot be negative"),
  // No practical limit, as in Laravel: long website enquiries arrive with far
  // more than 500 characters, and the old cap blocked saving them (and so
  // blocked Update/Send Quote). 60,000 stays within the TEXT column.
  notes: Yup.string().max(60000, "Notes are too long"),
  tellMeMore: Yup.string().max(60000, "Additional information is too long"),
});

// Next.js App Router does not remount a page component when only the query
// string changes on the same route — navigating from `/enquiry?select=1476`
// (editing) to plain `/enquiry` (sidebar "Enquiry" link, i.e. "new enquiry")
// keeps every useState/useRef in NewEnquiryPageInner alive with the previous
// event's data, even though the extensive editId-driven reset effects below
// try to clear it. Rather than extend that already-fragile reset chain
// further, force a clean remount whenever the edit target changes by keying
// the inner component on it — React then re-runs every hook from scratch.
/* Unit price cell for the Basics / Extras / custom-extra rows — parity with
   Laravel's `.create-sell-price` (new_enquiry.js): the price shows as plain
   text, double-click turns it into an input (only when the row is ticked,
   otherwise the same warning toast), and clicking away saves it and shows
   text again. A blank or invalid entry keeps the current price. */
const UNIT_PRICE_WARNING = "Please check the corresponding checkbox to change the unit price.";

function DblClickUnitPrice({
  value,
  enabled,
  onCommit,
}: {
  value: number;
  enabled: boolean;
  onCommit: (price: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  if (editing) {
    const commit = () => {
      const n = draft.trim() === "" ? NaN : Number(draft);
      if (Number.isFinite(n)) onCommit(n);
      setDraft("");
      setEditing(false);
    };
    return (
      <input
        type="number"
        step="0.01"
        autoFocus
        value={draft}
        placeholder={String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft("");
            setEditing(false);
          }
        }}
        className="h-8 w-16 rounded-lg border border-gray-200 bg-white px-1 text-center text-sm outline-none focus:border-primary transition-colors"
      />
    );
  }

  return (
    <span
      onDoubleClick={() => {
        if (!enabled) {
          toast.warning(UNIT_PRICE_WARNING, { toastId: "unit-price-warning" });
          return;
        }
        setEditing(true);
      }}
      title={enabled ? "Double-click to change" : undefined}
      className={`select-none ${enabled ? "cursor-pointer" : "text-gray-400"}`}
    >
      {value}
    </span>
  );
}

const NewEnquiryPage = () => {
  const searchParams = useSearchParams();
  const editId = searchParams?.get("select") ?? null;
  return <NewEnquiryPageInner key={editId || "new"} />;
};

const NewEnquiryPageInner = () => {
  const [showNameInput, setShowNameInput] = useState(false);
  const [showVenueInput, setShowVenueInput] = useState(false);
  // Summary sidebar defaults to open once a DJ is picked (item 8); the 3-dot
  // button lets the user hide/show it without losing the selection.
  //
  // This state governs the DESKTOP inline panel only. Below `xl` the summary is
  // an off-canvas drawer instead, and that needs its own state for one reason:
  // this one defaults to `true`, which is right for a docked side panel but
  // would mean a phone opens the page with a full-screen overlay already
  // covering the form. A drawer must always start shut.
  const [showSummaryDrawer, setShowSummaryDrawer] = useState(true);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);

  // Lock the page behind the drawer so a scroll gesture over the backdrop moves
  // the drawer's own content, not the form underneath. Mirrors Sidebar.tsx.
  useEffect(() => {
    if (!mobileSummaryOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileSummaryOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileSummaryOpen]);
  const [clientId, setClientId] = useState<null | number>(null);
  const [packageParams, setPackageParams] = useState<PackageParams>({
    event_date: "",
    staff: null,
    package_name: "",
  });
  // Needed early so usePackageData below can pass event_id — moved up from
  // where the rest of the searchParams-derived values are declared further
  // down, since that's after this hook runs.
  const searchParams = useSearchParams();
  const editId = searchParams?.get("select") ?? null;
  const [selectedPackageEquipments, setSelectedPackageEquipments] =
    useState<Record<string, boolean>>({});
  // Basics (Starting Package) items are bundled into the DJ package's base
  // price up to their default `quantity` (from package_user_equipments), but
  // — matching Laravel's editable Qty spinner — staff can bump a row's
  // quantity higher, in which case only the excess over the bundled default
  // is billed (see calculatePriceAddedToBill in the legacy app). Keyed by
  // equipment id, same as selectedPackageEquipments; a missing key means
  // "use the bundled default quantity".
  const [packageEquipmentQty, setPackageEquipmentQty] =
    useState<Record<string, number>>({});
  // Unit-price override for Basics items — matches Laravel's dblclick-to-edit
  // price field (new_enquiry.js `.create-sell-price`/`.new-sell-price`).
  // Missing key means "use the equipment's catalog sell_price".
  const [packageEquipmentPrice, setPackageEquipmentPrice] =
    useState<Record<string, number>>({});
  const [selectedExtras, setSelectedExtras] = useState<Record<string, boolean>>({});
  // Unit-price and quantity overrides for the DJ-package's predefined Extras
  // list — same parity requirement as Basics above (Laravel allows editing
  // both fields via the same dblclick pattern for Extras rows).
  const [extrasPrice, setExtrasPrice] = useState<Record<string, number>>({});
  const [extrasQty, setExtrasQty] = useState<Record<string, number>>({});
  const [restoredEditSelections, setRestoredEditSelections] = useState(false);

  // Advisory-only overbooking warning — parity with Laravel's stock math
  // (EquipmentAvailabilityCheck/checkTheQuantity: flag when
  // booked_elsewhere + requested > stock). Evaluated entirely from data
  // already sitting in `packageData` (stock + booked_quantity, computed
  // server-side once per date/DJ load) rather than a network call per
  // keystroke, so it reacts the instant the staff member types — no delay,
  // and one stable toastId per equipment so retyping UPDATES the same toast
  // instead of stacking a new one on every digit.
  const evaluateOverbook = (
    equipmentId: number | string | null | undefined,
    name: string | null | undefined,
    quantity: number,
    isAvailabilityCheck: boolean | null | undefined,
    stock: number | null | undefined,
    bookedElsewhere: number | null | undefined,
  ) => {
    if (!isAvailabilityCheck || equipmentId == null) return;
    const toastId = `overbook-${equipmentId}`;
    const totalStock = Number(stock) || 0;
    const booked = Number(bookedElsewhere) || 0;
    if (quantity + booked > totalStock) {
      const message = `The equipment ${name ?? ""} is being overbooked.`;
      if (toast.isActive(toastId)) {
        toast.update(toastId, { render: message });
      } else {
        toast.warning(message, { toastId });
      }
    } else if (toast.isActive(toastId)) {
      toast.dismiss(toastId);
    }
  };
  // Flips true the moment the user picks a DJ from the dropdown themselves
  // (as opposed to packageParams.staff being set by the edit-hydration effect
  // from the saved enquiry). See the packageData effect below for why this
  // distinction matters for whether a newly-loaded package defaults to
  // checked or preserves whatever was already ticked.
  const djManuallyChangedRef = useRef(false);

  // Card collapse state — enquiryDetails starts open, rigList collapsed
  const [cardsOpen, setCardsOpen] = useState<CardsOpen>({
    enquiryDetails: true,
    rigList: false,
    startingPackage: true,
    extras: true,
  });

  // Custom extras added via "Add Equipment" modal
  const [customExtras, setCustomExtras] = useState<CustomExtra[]>([]);
  // Package choices (ticks, Qty, unit prices, extras, notes) live in their own
  // state, outside Formik, so Formik's `dirty` never saw them: changing only
  // the package left Update disabled and Send Quote skipped the save, so the
  // quote went out with the previously-saved package. Any user edit to the
  // package sets this; it clears on load and after a successful save.
  const [packageEdited, setPackageEdited] = useState(false);
  // Set by onSubmit when the save actually succeeded, so Send Quote can stop
  // instead of quoting stale data when the save failed or didn't validate.
  const saveSucceededRef = useRef(false);
  // User edits to the package go through these so Update/Send Quote know the
  // package changed; loading/resetting uses the plain setters and does not.
  const editSelectedPackageEquipments: typeof setSelectedPackageEquipments = (v) => {
    setPackageEdited(true);
    setSelectedPackageEquipments(v);
  };
  const editPackageEquipmentQty: typeof setPackageEquipmentQty = (v) => {
    setPackageEdited(true);
    setPackageEquipmentQty(v);
  };
  const editPackageEquipmentPrice: typeof setPackageEquipmentPrice = (v) => {
    setPackageEdited(true);
    setPackageEquipmentPrice(v);
  };
  const editSelectedExtras: typeof setSelectedExtras = (v) => {
    setPackageEdited(true);
    setSelectedExtras(v);
  };
  const editExtrasPrice: typeof setExtrasPrice = (v) => {
    setPackageEdited(true);
    setExtrasPrice(v);
  };
  const editExtrasQty: typeof setExtrasQty = (v) => {
    setPackageEdited(true);
    setExtrasQty(v);
  };
  const editCustomExtras: typeof setCustomExtras = (v) => {
    setPackageEdited(true);
    setCustomExtras(v);
  };
  const editExtrasOverrides: typeof setExtrasOverrides = (v) => {
    setPackageEdited(true);
    setExtrasOverrides(v);
  };

  // Per-equipment notes overrides (keyed by equipment id string)
  const [extrasOverrides, setExtrasOverrides] = useState<Record<string, { notes: string; rig_notes: string }>>({});

  // Editable Notes modal
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  // Bumped by the notes popup's Save on an existing event: the effect below
  // then saves the whole form, exactly like the Update button.
  const [notesSaveRequest, setNotesSaveRequest] = useState(0);
  const handledNotesSaveRequest = useRef(0);
  const [notesEditValues, setNotesEditValues] = useState({ notes: "", rig_notes: "" });
  const notesOnSaveRef = useRef<((notes: string, rig_notes: string) => void) | null>(null);

  // Add Equipment modal — field order/types mirror the legacy system:
  // name → cost → sell → "Do you have this Equipment?" → (Yes ? quantity : supplier)
  const [addEquipModalOpen, setAddEquipModalOpen] = useState(false);
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [addEquipForm, setAddEquipForm] = useState({
    has_equipment: "no" as "yes" | "no",
    name: "",
    cost_price: "",
    sell_price: "",
    quantity: "",
    supplier_id: "" as string | number,
    supplier_name: "",
  });

  // Send Quote modal
  const [sendQuoteOpen, setSendQuoteOpen] = useState(false);
  const [sendQuoteData, setSendQuoteData] = useState<{
    template: unknown;
    companies: unknown;
    eventId: string;
  }>({ template: null, companies: null, eventId: "" });
  const [sendQuoteLoading, setSendQuoteLoading] = useState(false);

  // Ref to capture created/edited enquiry ID for Send Quote
  const lastEnquiryIdRef = useRef<string | null>(null);

  // Summary sidebar height is now pure CSS — see the `aside` near the bottom of
  // this file. The previous approach measured `window.innerHeight - rect.top`
  // in a `useLayoutEffect` and it was wrong in three separate ways:
  //
  //   1. No dependency array, so it re-ran after *every* render.
  //   2. `rect.top` means two different things for the same element depending on
  //      whether `position: sticky` has engaged — its in-flow offset before, the
  //      pinned offset after. The cap therefore changed as you scrolled.
  //   3. It measured against `window`, but the real scrollport is the
  //      `overflow-y-auto` box in LayoutClient, not the viewport.
  //
  // Mounting the panel while already scrolled down (which is exactly what
  // happens — it only appears once a DJ is picked, by which point you have
  // scrolled) produced a large `rect.top` and collapsed the cap to its 240px
  // floor. That truncated the panel and cut off the Rig List row at its bottom:
  // client-reported "awkward top gap and hiding text (e.g. the word Rig List)".

  // Printing. Two sheets share one mechanism:
  //   "enquiry" — the page header's Print button: the whole enquiry form as it
  //               currently stands (filled or blank) plus equipment and rig notes.
  //   "rig"     — the summary panel's Print button: rig list and notes only.
  //
  // The markup is portalled to <body> (see the `#print-section` block in
  // globals.css) so it escapes the app shell's nested `overflow-y-auto` +
  // `rounded-3xl` containers — printing it in place clipped it to the scrollport
  // and dropped everything below the fold.
  const [printMode, setPrintMode] = useState<"enquiry" | "rig" | null>(null);

  // The print is fired from an effect rather than straight out of the click
  // handler because the sheet's content depends on `printMode`: window.print()
  // snapshots the DOM synchronously, so calling it in the handler would capture
  // the markup from *before* the mode was applied — i.e. the previous sheet, or
  // nothing at all on the first press.
  useEffect(() => {
    if (!printMode) return;
    const body = document.body;
    body.classList.add("print-scoped");
    const cleanup = () => {
      body.classList.remove("print-scoped");
      window.removeEventListener("afterprint", cleanup);
      setPrintMode(null);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    return () => {
      body.classList.remove("print-scoped");
      window.removeEventListener("afterprint", cleanup);
    };
  }, [printMode]);

  const { data: clientDropdownName } = useClientDropdown();
  const { data: venueDropdownName } = useVenueDropdown();
  const { data: djDropdownData } = useDjDropdown();
  // event_id excludes THIS event's own already-saved booking from the
  // "already booked elsewhere" figure the backend computes — otherwise
  // editing an existing enquiry double-counts its own booking against
  // itself and can flag "overbooked" on a quantity that's already saved and
  // was never actually a problem.
  const { data: packageData, isLoading: isPackageLoading } = usePackageData({
    ...packageParams,
    event_id: editId,
  });
  const { data: clientDetails } = useSingleClient(!showNameInput && clientId ? clientId : null);
  const { data: supplierDropdownData } = useSupplierDropdown();

  // Re-evaluate every currently-ticked row's overbook status. Laravel fires
  // this on the date picker's onSelect and on DJ change (availability is
  // date-specific, so rows fine for the old date can clash on the new one) —
  // here it also doubles as the general "packageData just changed" refresh,
  // called from the effect below once the new date/DJ's booked_quantity
  // figures have arrived.
  const runOverbookCheckAll = () => {
    const pkgEquip = (packageData?.data?.equipments?.package_user_equipments ??
      []) as PackageUserEquipment[];
    for (const it of pkgEquip) {
      const equipment = it.equipment ?? null;
      const id = it.equipment_id ?? equipment?.id ?? it.id;
      const key = id != null ? String(id) : null;
      if (!key || !selectedPackageEquipments[key]) continue;
      const basicQty = Number(it.quantity ?? 1);
      evaluateOverbook(
        equipment?.id,
        equipment?.name,
        Number(packageEquipmentQty[key] ?? basicQty),
        equipment?.is_availabilty_check,
        equipment?.quantity,
        equipment?.booked_quantity,
      );
    }

    const extras = (packageData?.data?.extras ?? []) as ExtraItem[];
    for (const ex of extras) {
      const key = ex.id != null ? String(ex.id) : "";
      if (!key || !selectedExtras[key]) continue;
      evaluateOverbook(
        ex.id,
        ex.name,
        Number(extrasQty[key] ?? 1),
        ex.is_availabilty_check,
        ex.quantity,
        ex.booked_quantity,
      );
    }
  };

  const createEnquiry = useCreateEnquiry();
  const updateEnquiry = useUpdateEnquiry();
  const addEquipmentMutation = useAddEquipment();
  const formikRef = useRef<FormikProps<EnquiryFormValues>>(null);

  // Notes popup "Save" on an existing event saves the whole form (same submit
  // as Update). It runs from an effect so the note is already in state when
  // the form is submitted — submitting straight from the click handler would
  // send the form without it. New enquiries keep the old behaviour (the note
  // waits for the first Save), since saving would create the enquiry.
  useEffect(() => {
    if (!notesSaveRequest || notesSaveRequest === handledNotesSaveRequest.current) return;
    handledNotesSaveRequest.current = notesSaveRequest;
    const form = formikRef.current;
    if (!form) return;
    saveSucceededRef.current = false;
    (async () => {
      try {
        await form.submitForm();
      } catch {
        // Reported below like any other failed save.
      }
      if (!saveSucceededRef.current) {
        toast.error("The note was added but the event wasn't saved. Please check the form and click Update.");
      }
    })();
  }, [notesSaveRequest]);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: enquiryItem } = useGetEnquiry(editId ?? undefined);
  const { isAdmin, userId } = useRole();

  // /user/get-dropdown excludes soft-deleted users, so an enquiry whose
  // assigned DJ has since left/been deactivated has a dj_id that matches NO
  // option in djDropdownData — Ant Select then renders blank even though
  // values.dj.id is correctly populated, since it looks up the display label
  // from the options list rather than from the stored value alone. Splicing
  // in a synthetic entry from the enquiry's own DJ relation (now included by
  // GET /enquiry/:id) guarantees the Select always has a matching option for
  // whichever DJ this specific enquiry is actually assigned to.
  const djOptionsData = useMemo(() => {
    // Staff only ever books their own package — the full DJ roster is an
    // Admin-only concern (assigning enquiries to whichever DJ is free).
    const full = djDropdownData ?? [];
    const base = isAdmin ? full : full.filter((u) => u.id === userId);
    const editedDj = enquiryItem?.users_events_dj_idTousers;
    if (editedDj?.id != null && !base.some((u) => u.id === editedDj.id)) {
      return [...base, editedDj];
    }
    return base;
  }, [djDropdownData, enquiryItem, isAdmin, userId]);

  // Same problem, same fix, for the client Name select: Staff/DJ accounts get
  // a client dropdown scoped to only clients they've dealt with
  // (client.controller.js:listclientdropdown — created_by or dj_id match), so
  // a client who just submitted a brand-new enquiry themselves has no entry
  // in that scoped list yet. clientId is correctly populated, but the Select
  // has no option to resolve a label from and falls back to showing the raw
  // id. Splice in a synthetic entry from the enquiry's own client relation
  // (now included by GET /enquiry/:id) so there's always a match.
  const clientOptionsData = useMemo(() => {
    const base = clientDropdownName ?? [];
    const editedClient = enquiryItem?.users_events_user_idTousers;
    if (editedClient?.id != null && !base.some((c) => c.id === editedClient.id)) {
      return [...base, editedClient];
    }
    return base;
  }, [clientDropdownName, enquiryItem]);

  // Keep lastEnquiryIdRef in sync with editId
  useEffect(() => {
    if (editId) lastEnquiryIdRef.current = editId;
  }, [editId]);

  useEffect(() => {
    if (!clientDetails || !formikRef.current) return;
    Promise.resolve().then(() => {
      /* setFieldValue PER FIELD — deliberately NOT setValues, not even with a
         functional updater.

         This was the actual "edit form populates the first time, then comes
         back blank" bug. Formik's setValues resolves a functional updater
         OUTSIDE the reducer, against `state.values` from the last COMMITTED
         render (it's captured in a useEventCallback ref that's only refreshed
         in a layout effect), and the reducer then does a wholesale replace:
         `values: msg.payload`. So `setValues(prev => ...)` hands you exactly
         the same stale snapshot as reading formikRef.current.values would —
         taking `prev` from Formik buys nothing here.

         That matters because this effect and the enquiryItem-hydration effect
         below both defer their writes with Promise.resolve().then(). On a warm
         React Query cache both microtasks drain before React re-renders, so
         BOTH resolve against the same pre-hydration (blank) snapshot. The
         hydration effect dispatches the full enquiry, then this one dispatches
         {...blank, name, address, email, number} and wholesale-replaces it —
         leaving precisely the four fields this effect owns populated and DJ /
         venue / event date / times / deposit / details blank.

         setFieldValue is immune: its reducer case composes against LIVE state
         (`setIn(state.values, field, value)`), so these four fields can never
         clobber a sibling field, in any interleaving. */
      const setField = formikRef.current?.setFieldValue;
      if (!setField) return;
      // shouldValidate=false: these are programmatic hydration writes, not user
      // edits, so they shouldn't surface validation errors on an untouched form.
      if (!showNameInput && clientId != null) {
        setField("name", String(clientId), false);
      }
      if (clientDetails.address != null) setField("address", clientDetails.address, false);
      if (clientDetails.email != null) setField("email", clientDetails.email, false);
      if (clientDetails.contact_number != null) {
        setField("number", clientDetails.contact_number, false);
      }
    });
  }, [clientDetails, showNameInput, clientId]);

  /* Reset-or-hydrate for the current editId — deliberately ONE effect, not two.

     This used to be split into this effect (hydrate from enquiryItem) and a
     separate effect that called formikRef.current.resetForm() whenever editId
     changed. That was the actual bug: resetForm() ran SYNCHRONOUSLY inside its
     own effect, while this effect's setValues() is deferred via
     Promise.resolve().then(). React runs every effect for a commit in
     definition order before yielding, so when enquiryItem is already warm in
     the React Query cache (e.g. navigating here from Open Enquiry) both
     effects fire in the SAME commit — and the synchronous resetForm() in the
     later effect always executed after this effect had merely SCHEDULED its
     update, wiping it out every time. On a hard refresh there's no warm cache,
     so enquiryItem arrives in a later commit than the reset — different
     commits, no race, works "by accident". That's exactly the reported
     "works on refresh, not on click-through" split.

     Fix: only one effect ever touches the form for a given editId, and it
     decides reset-vs-hydrate itself by checking whether the fetched
     enquiryItem actually corresponds to the currently-requested editId (its
     `id` can lag behind editId for one render after navigating to a
     different enquiry, since react-query keeps serving the previous cached
     value until the new fetch resolves). */
  const hydratedForIdRef = useRef<string | null>(null);
  // Separate from hydratedForIdRef: that ref guards the RESET branch (don't
  // reset twice for the same target). This one guards the whole-form setValues
  // DISPATCH in the hydrate branch, so a background refetch of an enquiry the
  // user is already editing can't wholesale-replace their in-progress typing.
  const formValuesHydratedForIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!formikRef.current) return;

    const matchesCurrentTarget =
      editId != null && enquiryItem != null && String(enquiryItem.id) === String(editId);

    if (!matchesCurrentTarget) {
      // Either there's no editId (fresh "new enquiry"), or enquiryItem hasn't
      // caught up to a just-changed editId yet. Reset once per editId change
      // so stale data from a previously-edited enquiry can't linger — but
      // only if we haven't already reset for this target.
      if (hydratedForIdRef.current !== editId) {
        hydratedForIdRef.current = editId;
        setRestoredEditSelections(false);
        setPackageEdited(false);
        setSelectedPackageEquipments({});
        setSelectedExtras({});
        setCustomExtras([]);
        setExtrasOverrides({});
        setPackageEquipmentQty({});
        setPackageEquipmentPrice({});
        setExtrasPrice({});
        setExtrasQty({});
        try { formikRef.current.resetForm(); } catch {}
        if (editId) {
          try {
            queryClient.invalidateQueries({ queryKey: ["enquiry-item", editId], refetchType: "all" });
          } catch {}
        }
      }
      return;
    }

    // enquiryItem now matches editId — hydrate. Mark this target as handled so
    // a later re-run (e.g. a background refetch of the same enquiry) doesn't
    // blow away in-progress edits by resetting again.
    hydratedForIdRef.current = editId;

    const nameVal = enquiryItem.user_id
      ? String(enquiryItem.user_id)
      : enquiryItem.client_id
        ? String(enquiryItem.client_id)
        : (enquiryItem.name ?? "");
    const venueVal = enquiryItem.venue_id
      ? String(enquiryItem.venue_id)
      : (enquiryItem.new_venue_name ?? enquiryItem.venue) ?? "";
    const newVals: EnquiryFormValues = {
      name: nameVal,
      address: enquiryItem.address ?? "",
      email: enquiryItem.email ?? "",
      number: enquiryItem.contact_number ?? "",
      venue: venueVal,
      eventDate: enquiryItem.date ? dayjs(enquiryItem.date).format("YYYY-MM-DD") : (enquiryItem.event_date ?? ""),
      endTime: enquiryItem.end_time ? dayjs(enquiryItem.end_time).format("HH:mm") : (enquiryItem.end_time ?? ""),
      startTime: enquiryItem.start_time ? dayjs(enquiryItem.start_time).format("HH:mm") : (enquiryItem.start_time ?? ""),
      dj: {
        id: enquiryItem.dj_id ?? enquiryItem.users_events_dj_idTousers?.id ?? enquiryItem.dj?.id ?? "",
        name: enquiryItem.dj_name ?? enquiryItem.users_events_dj_idTousers?.name ?? enquiryItem.dj?.name ?? "",
      },
      eventType: enquiryItem.event_type ?? "",
      depositAmount: (function (d) {
        if (d == null) return "";
        if (typeof d === "object") {
          if (Array.isArray((d as { d?: unknown[] }).d) && (d as { d?: unknown[] }).d!.length) return (d as { d: unknown[] }).d[0] as string | number;
          if ((d as { amount?: unknown }).amount != null) return (d as { amount: unknown }).amount as string | number;
          return "";
        }
        return d;
      })(enquiryItem.deposit_amount),
      notes: enquiryItem.notes ?? enquiryItem.details ?? "",
      tellMeMore: enquiryItem.event_details ?? enquiryItem.details ?? "",
    };

    // Dispatch the whole-form hydration once per editId. A background refetch
    // of the SAME enquiry (new enquiryItem object, same underlying data) still
    // reaches this point, and re-dispatching a wholesale setValues for it would
    // silently discard whatever the user has typed since. Guarding on editId
    // means later refetches leave in-progress edits alone.
    if (formValuesHydratedForIdRef.current !== editId) {
      Promise.resolve().then(() => {
        const formik = formikRef.current;
        // Only claim this editId as hydrated once the dispatch has actually
        // gone out — marking it before the microtask ran would leave the form
        // permanently blank if formikRef were momentarily detached here.
        if (!formik) return;
        formValuesHydratedForIdRef.current = editId;
        // Wholesale replace is correct HERE (unlike the clientDetails effect):
        // newVals is a complete EnquiryFormValues built from this enquiry, so
        // it isn't relying on, and can't drop, anything already in state.
        formik.setValues(newVals);
        try {
          if (nameVal) formik.setFieldValue("name", nameVal, false);
          if (venueVal) formik.setFieldValue("venue", venueVal, false);
        } catch {}
      });
    }

    if (enquiryItem.client_id) setClientId(Number(enquiryItem.client_id));
    if (enquiryItem.user_id) setClientId(Number(enquiryItem.user_id));
    setPackageParams((prev) => ({
      ...prev,
      event_date: enquiryItem.date ? dayjs(enquiryItem.date).format("DD-MM-YYYY") : (enquiryItem.event_date ?? prev.event_date),
      package_name: enquiryItem.dj_package_name ?? prev.package_name,
      staff: enquiryItem.dj_id ?? enquiryItem.staff_id ?? prev.staff,
    }));

    try {
      const pkgMap: Record<string, boolean> = {};
      const extrasMap: Record<string, boolean> = {};
      const overridesMap: Record<string, { notes: string; rig_notes: string }> = {};
      const qtyMap: Record<string, number> = {};
      const basicPriceMap: Record<string, number> = {};
      const extraPriceMap: Record<string, number> = {};
      const extraQtyMap: Record<string, number> = {};
      if (Array.isArray(enquiryItem.event_packages)) {
        for (const p of enquiryItem.event_packages) {
          const eqId = p?.equipment_id ?? p?.equipment?.id ?? null;
          if (eqId != null) {
            const key = String(eqId);
            // package_type_id 1/"BASIC" = Starting Package, 2/"EXTRAS" = Extra
            // (see makePackage in the backend enquiry controller). Older rows
            // saved before that FK was populated have package_type_id null —
            // for those, fall back to the old "mark both" behaviour rather
            // than guessing wrong and hiding a legitimately-saved item.
            const typeLabel = String(p?.package_types?.type ?? "").toUpperCase();
            const typeId = p?.package_type_id != null ? String(p.package_type_id) : null;
            const isExtra = typeLabel === "EXTRAS" || typeId === "2";
            const isBasic = typeLabel === "BASIC" || typeId === "1";
            if (isExtra) {
              extrasMap[key] = true;
            } else if (isBasic) {
              pkgMap[key] = true;
            } else {
              pkgMap[key] = true;
              extrasMap[key] = true;
            }
            const savedNotes = p?.notes ?? "";
            const savedRigNotes = p?.rig_notes ?? "";
            if (savedNotes || savedRigNotes) {
              overridesMap[key] = { notes: savedNotes, rig_notes: savedRigNotes };
            }
            // Restore the previously-saved edited quantity for Basics rows
            // (event_package.quantity holds the full edited quantity, same
            // semantics as Laravel) so re-opening a confirmed event's
            // enquiry shows the staff-entered qty rather than resetting to
            // the DJ package's bundled default.
            if ((isBasic || (!isExtra && !isBasic)) && p?.quantity != null) {
              qtyMap[key] = Number(p.quantity);
            }
            // Same for Extras rows. This has to stand on its own rather than
            // hang off the sell_price restore below — an extra saved with a
            // null sell_price would otherwise silently lose its quantity and
            // snap back to 1 on reopen.
            if (isExtra && p?.quantity != null) {
              extraQtyMap[key] = Number(p.quantity);
            }
            // Restore a staff-edited unit price the same way as quantity —
            // event_package.sell_price holds whatever was saved, catalog
            // default or edited, and re-opening this enquiry must show that
            // exact value back rather than silently reverting to catalog.
            if (p?.sell_price != null) {
              if (isExtra) {
                extraPriceMap[key] = Number(p.sell_price);
              } else if (isBasic || (!isExtra && !isBasic)) {
                basicPriceMap[key] = Number(p.sell_price);
              }
            }
          }
        }
      }
      Promise.resolve().then(() => {
        setSelectedPackageEquipments(pkgMap);
        setSelectedExtras(extrasMap);
        setExtrasOverrides(overridesMap);
        setPackageEquipmentQty(qtyMap);
        setPackageEquipmentPrice(basicPriceMap);
        setExtrasPrice(extraPriceMap);
        setExtrasQty(extraQtyMap);
        setRestoredEditSelections(true);
      });
    } catch {}
  }, [enquiryItem, editId, queryClient]);

  useEffect(() => {
    if (packageData?.data) {
      const pkgEquip = (packageData.data.equipments?.package_user_equipments ?? []) as PackageUserEquipment[];
      const initPkg: Record<string, boolean> = {};
      for (const it of pkgEquip) {
        const id = it.equipment_id ?? it.equipment?.id ?? it.id;
        if (id != null) initPkg[String(id)] = true;
      }
      const extras = (packageData.data.extras ?? []) as ExtraItem[];
      const initExtras: Record<string, boolean> = {};
      for (const ex of extras) {
        if (ex.id != null) initExtras[String(ex.id)] = false;
      }

      Promise.resolve().then(() => {
        /* Gate on editId ALONE, not on `restoredEditSelections`.

           With a warm React Query cache this effect and the enquiryItem
           effect can run in the same microtask drain. Because
           `restoredEditSelections` is captured in this closure at render
           time, it still reads false here even when the enquiryItem effect
           has just set it true and restored the saved ticks — so the old
           condition fell through to the hard overwrite below and wiped them.
           That's why selected equipment appeared only after a hard refresh
           (cold cache ⇒ the two effects land in separate ticks).

           In edit mode the saved event_package rows are the source of truth
           for the ORIGINAL DJ, so that initial load must never hard-reset —
           merge in any package/extra keys we don't know about as unticked
           and leave existing (restored) entries alone. The merge is
           idempotent, so the re-run triggered when restoredEditSelections
           flips is harmless.

           BUT once the user has actually picked a *different* DJ from the
           dropdown (djManuallyChangedRef), that "preserve" behaviour is
           wrong: this packageData response is now for a DJ that was never
           saved on this enquiry, so there is no prior selection to protect —
           it should default to fully checked, exactly like the fresh-
           enquiry path below. Without this, switching DJs mid-edit left
           every Starting Package item unticked (merged in as `false`) and
           never checked, since editId being truthy always took the
           preserve-only branch regardless of whether the DJ had changed. */
        if (editId && !djManuallyChangedRef.current) {
          setSelectedPackageEquipments((prev) => {
            const merged = { ...prev };
            for (const key of Object.keys(initPkg)) {
              if (!(key in merged)) merged[key] = false;
            }
            return merged;
          });
          setSelectedExtras((prev) => {
            const merged = { ...prev };
            for (const key of Object.keys(initExtras)) {
              if (!(key in merged)) merged[key] = false;
            }
            return merged;
          });
          // DJ unchanged, so this is a plain date edit — existing selections
          // and qty overrides carry over as-is, but packageData just arrived
          // with fresh booked_quantity figures for the new date, so re-check.
          runOverbookCheckAll();
          return;
        }
        setSelectedPackageEquipments(initPkg);
        setSelectedExtras(initExtras);
        // Fresh enquiry, or the user just switched to a different DJ mid-edit:
        // there's no prior saved quantity to protect for this package, so
        // drop any overrides and fall back to the new DJ's bundled defaults
        // (packageEquipmentQty[key] ?? item.quantity, read at render time).
        setPackageEquipmentQty({});
        setPackageEquipmentPrice({});
        setExtrasPrice({});
        setExtrasQty({});

        // Laravel re-checks availability for every Starting Package row when
        // the DJ changes (a different DJ means a different equipment list, so
        // clashes on the event date can appear or disappear). `packageData`
        // already carries booked_quantity for this date, so this is
        // synchronous — no round trip. Read straight off initPkg and the
        // bundled defaults — the state setters above have not landed yet
        // inside this closure.
        const rows = (packageData?.data?.equipments?.package_user_equipments ??
          []) as PackageUserEquipment[];
        for (const it of rows) {
          const equipment = it.equipment ?? null;
          const id = it.equipment_id ?? equipment?.id ?? it.id;
          const key = id != null ? String(id) : null;
          if (!key || !initPkg[key]) continue;
          evaluateOverbook(
            equipment?.id,
            equipment?.name,
            Number(it.quantity ?? 1),
            equipment?.is_availabilty_check,
            equipment?.quantity,
            equipment?.booked_quantity,
          );
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packageData, editId, restoredEditSelections]);

  // Saved Extras rows whose equipment isn't in the loaded Extras list (e.g.
  // an item made with "Add New Equipment" just before the first Save, while
  // the cached list predates it) were invisible after the page switched to
  // edit mode — so they dropped out of the total and the next Update deleted
  // them. Bring them back as custom-extra rows, ticked, with their saved
  // price/qty/notes. Plain setters: this is loading, not a user edit.
  useEffect(() => {
    if (!editId || !restoredEditSelections || !packageData?.data) return;
    if (!enquiryItem || String(enquiryItem.id) !== String(editId)) return;
    const listed = new Set<string>([
      ...((packageData.data.extras ?? []) as ExtraItem[]).map((e) => String(e.id)),
      ...((packageData.data.equipments?.package_user_equipments ?? []) as PackageUserEquipment[]).map((it) =>
        String(it.equipment_id ?? it.equipment?.id ?? it.id),
      ),
    ]);
    const missing: CustomExtra[] = [];
    type SavedPackageRow = {
      equipment_id?: string | number | null;
      equipment?: { id?: string | number; name?: string } | null;
      package_types?: { type?: string } | null;
      package_type_id?: string | number | null;
      sell_price?: string | number | null;
      cost_price?: string | number | null;
      quantity?: number | null;
      notes?: string | null;
      rig_notes?: string | null;
    };
    for (const p of (enquiryItem.event_packages ?? []) as SavedPackageRow[]) {
      const eqId = p?.equipment_id ?? p?.equipment?.id;
      const typeLabel = String(p?.package_types?.type ?? "").toUpperCase();
      const isExtra = typeLabel === "EXTRAS" || String(p?.package_type_id ?? "") === "2";
      if (eqId == null || !isExtra || listed.has(String(eqId))) continue;
      missing.push({
        tempId: `saved-${eqId}`,
        equipment_id: Number(eqId),
        name: p?.equipment?.name ?? "Item",
        sell_price: Number(p?.sell_price ?? 0),
        cost_price: Number(p?.cost_price ?? 0),
        quantity: Number(p?.quantity ?? 1) || 1,
        notes: p?.notes ?? "",
        rig_notes: p?.rig_notes ?? "",
        selected: true,
      });
    }
    if (!missing.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCustomExtras((prev) => {
      const have = new Set(prev.map((c) => String(c.equipment_id)));
      const add = missing.filter((m) => !have.has(String(m.equipment_id)));
      return add.length ? [...prev, ...add] : prev;
    });
  }, [editId, restoredEditSelections, packageData, enquiryItem]);

  // A confirmed/completed booking keeps the package price it was booked at.
  // Editing it (e.g. adding a dry ice machine) adds to THAT price, not to the
  // DJ package's current one — so a £6,000 booking plus £350 stays £6,350
  // after the package moves to £7,000. Same for the DJ's cost (profit).
  // Worked out from the booking's saved figures: saved net total minus the
  // saved extras and extra-unit charges = the package price it was sold at.
  // Only while the booking's own DJ + package are still selected; picking a
  // different DJ/package uses that package's current price, as before.
  const bookedPackagePrice = useMemo(() => {
    if (!editId || !enquiryItem || String(enquiryItem.id) !== String(editId)) return null;
    const ev = enquiryItem as Record<string, unknown> & {
      event_status_id?: number | string | null;
      event_packages?: Array<{
        package_types?: { type?: string } | null;
        package_type_id?: number | string | null;
        sell_price?: number | string | null;
        quantity?: number | null;
        price_added_to_bill?: number | string | null;
      }>;
    };
    const status = Number(ev.event_status_id);
    if (status !== 2 && status !== 3) return null;
    const sameDj = String(packageParams.staff ?? "") === String(ev.dj_id ?? "");
    const samePackage = String(packageParams.package_name ?? "") === String(ev.dj_package_name ?? "");
    if (!sameDj || !samePackage) return null;
    const num = (v: unknown) => {
      const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
      return Number.isFinite(n) ? n : NaN;
    };
    const net = ev.is_vat_available_for_the_event
      ? num(ev.event_amount_without_vat ?? ev.total_cost_for_equipment)
      : num(ev.total_cost_for_equipment);
    if (!Number.isFinite(net)) return null;
    let addOns = 0;
    for (const p of ev.event_packages ?? []) {
      const isExtra = String(p?.package_types?.type ?? "").toUpperCase() === "EXTRAS" || String(p?.package_type_id ?? "") === "2";
      if (isExtra) addOns += (num(p.sell_price) || 0) * (Number(p.quantity) || 1);
      else addOns += num(p.price_added_to_bill) || 0;
    }
    const base = Math.round((net - addOns) * 100) / 100;
    // Saved figures that don't add up (some imported records) → don't guess.
    if (!Number.isFinite(base) || base < 0) return null;
    const cost = num(ev.dj_cost_price_for_event);
    return { sell: base, cost: Number.isFinite(cost) ? cost : null };
  }, [editId, enquiryItem, packageParams.staff, packageParams.package_name]);

  const { equipmentList, rigNotesList, totalPrice } = useMemo(() => {
    // `qty` is carried through so both panels can show "2 X Name" — the rig
    // list and the confirmed-event drawer label items the same way, and a
    // count is only useful if it is always present (including 1).
    const eqList: Array<{ name: string; notes?: string | null; qty: number }> = [];
    const rnList: Array<{ name: string; rig_notes: string; qty: number; notes?: string | null }> = [];
    let total = 0;

    const basePrice = bookedPackagePrice?.sell ?? packageData?.data?.equipments?.sell_price ?? 0;
    total += Number(basePrice) || 0;

    // Basics — bundled into the DJ package's base price up to each item's
    // default `quantity` (matches Laravel's price_added_to_bill). Staff can
    // edit the Qty box higher than that default; only the excess over the
    // bundled default gets billed on top of `basePrice` above. No notes;
    // rig_notes only if user entered via modal.
    const pkgEquip = (packageData?.data?.equipments?.package_user_equipments ?? []) as PackageUserEquipment[];
    for (const it of pkgEquip) {
      const equipment = it.equipment ?? null;
      const id = it.equipment_id ?? equipment?.id ?? it.id;
      const key = id != null ? String(id) : null;
      if (key && selectedPackageEquipments[key]) {
        const basicQty = Number(it.quantity ?? 1);
        const editedQty = Number(packageEquipmentQty[key] ?? basicQty);
        const unit = Number(packageEquipmentPrice[key] ?? equipment?.sell_price ?? 0);
        const billedQty = Math.max(0, editedQty - basicQty);
        total += unit * billedQty;
        const override = extrasOverrides[key];
        // Basics rows have no notes field, matching Laravel — see the
        // equipment_data payload comment below for the source reference.
        eqList.push({ name: equipment?.name ?? "", notes: null, qty: editedQty });
        // Fall back to the equipment's own saved rig_notes, same as the Extras
        // loop below does for `ex.rig_notes` — a preselected Basics item's rig
        // note was never reaching here because only the override was checked.
        const rigNotes = override?.rig_notes ?? equipment?.rig_notes ?? "";
        if (rigNotes) rnList.push({ name: equipment?.name ?? "", rig_notes: rigNotes, qty: editedQty, notes: null });
      }
    }

    // Extras — notes from modal override or item default; rig_notes from override or item default
    const extras = (packageData?.data?.extras ?? []) as ExtraItem[];
    for (const ex of extras) {
      const id = ex.id;
      const extKey = id != null ? String(id) : "";
      // Extras always start at 1 (Laravel renders these rows with a hardcoded
      // value="1"). `ex.quantity` here is the equipment's total STOCK count,
      // not a per-package default, so it must never be used as the fallback.
      const qty = Number(extrasQty[extKey] ?? 1);
      const unit = Number(extrasPrice[extKey] ?? ex.sell_price ?? 0);
      if (id != null && selectedExtras[String(id)]) {
        total += Number(unit) * Number(qty);
        const override = extrasOverrides[String(id)];
        const notes = override?.notes ?? (ex as ExtraItem & { notes?: string }).notes ?? null;
        eqList.push({ name: ex.name ?? "", notes: notes || null, qty });
        const rigNotes = override?.rig_notes ?? ex.rig_notes ?? "";
        if (rigNotes) rnList.push({ name: ex.name ?? "", rig_notes: rigNotes, qty, notes: notes || null });
      }
    }

    // Custom extras
    for (const ex of customExtras) {
      if (ex.selected === false) continue;
      total += Number(ex.sell_price) * Number(ex.quantity);
      eqList.push({ name: ex.name, notes: ex.notes || null, qty: Number(ex.quantity) || 1 });
      if (ex.rig_notes) rnList.push({ name: ex.name, rig_notes: ex.rig_notes, qty: Number(ex.quantity) || 1, notes: ex.notes || null });
    }

    // Stored rig_notes very often open with the item's own name (sometimes as
    // the entire value), which produced "1x Professional DJ/Host" as the
    // title immediately followed by "Professional DJ/Host" as the first note
    // line — the exact duplication already fixed on the standalone Rig List
    // page and the Confirmed Events drawer, applied here too so all three
    // agree.
    const stripTag = (s: string) =>
      s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().toLowerCase();
    const dedupedRnList = rnList.map((r) => {
      const normalizedName = stripTag(r.name);
      const cleaned = (r.rig_notes ?? "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/\r\n|\r/g, "\n")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .filter((l) => stripTag(l) !== normalizedName)
        .join("\n");
      return { ...r, rig_notes: cleaned };
    });

    return { equipmentList: eqList, rigNotesList: dedupedRnList, totalPrice: total };
  }, [
    packageData,
    bookedPackagePrice,
    selectedPackageEquipments,
    packageEquipmentQty,
    packageEquipmentPrice,
    selectedExtras,
    extrasOverrides,
    extrasPrice,
    extrasQty,
    customExtras,
  ]);

  const openNotesModal = (
    title: string,
    currentNotes: string,
    currentRigNotes: string,
    onSave: (notes: string, rig_notes: string) => void,
  ) => {
    void title;
    notesOnSaveRef.current = onSave;
    setNotesEditValues({ notes: currentNotes, rig_notes: currentRigNotes });
    setNotesModalOpen(true);
  };

  const resetAddEquipForm = () => {
    setAddEquipForm({ has_equipment: "no", name: "", cost_price: "", sell_price: "", quantity: "", supplier_id: "", supplier_name: "" });
    setShowNewSupplier(false);
  };

  const handleAddEquipmentSave = async () => {
    const ownsEquipment = addEquipForm.has_equipment === "yes";

    if (!addEquipForm.name.trim()) {
      toast.error("Equipment name is required");
      return;
    }
    // Cost/sell price are intentionally NOT validated as required — both may
    // be left blank and fall through to 0 via the `|| 0` conversions below.
    // (Laravel marks both required; the client asked for them to be optional,
    // so this matches the Equipment modal rather than Laravel.)
    // Legacy parity: owning the equipment requires a quantity; hiring it in
    // requires a supplier (either picked from the list or typed in as new).
    if (ownsEquipment && !String(addEquipForm.quantity).trim()) {
      toast.error("Quantity is required");
      return;
    }
    if (!ownsEquipment && !addEquipForm.supplier_id && !addEquipForm.supplier_name.trim()) {
      toast.error("Supplier company name is required");
      return;
    }

    const quantity = ownsEquipment ? Number(addEquipForm.quantity) || 1 : 1;

    let equipmentId = 0;
    try {
      const created = await addEquipmentMutation.mutateAsync({
        name: addEquipForm.name,
        cost_price: Number(addEquipForm.cost_price) || 0,
        sell_price: Number(addEquipForm.sell_price) || 0,
        quantity,
        status: "ACTIVE",
        is_availabilty_check: ownsEquipment,
        // Supplier only applies when the item is hired in. `supplier_name`
        // makes the API create the supplier and link it in one call.
        ...(ownsEquipment
          ? {}
          : addEquipForm.supplier_name.trim()
            ? { supplier_name: addEquipForm.supplier_name.trim() }
            : { supplier_id: Number(addEquipForm.supplier_id) || undefined }),
      });
      equipmentId = created?.data?.id ?? created?.id ?? 0;
    } catch {
      return;
    }

    const sellPrice = Number(addEquipForm.sell_price) || 0;

    // The item is created in the main Equipment list, so it belongs in the
    // normal Extras list like any other equipment — not a separate row that
    // looks like it only exists for this client. Refetch Extras, then tick it
    // there with this quantity and price.
    await queryClient.refetchQueries({ queryKey: ["package-data"], type: "active" });
    const inExtras = queryClient
      .getQueriesData<{ data?: { extras?: ExtraItem[] } }>({ queryKey: ["package-data"] })
      .some(([, d]) => (d?.data?.extras ?? []).some((e) => String(e.id) === String(equipmentId)));

    if (equipmentId && inExtras) {
      const key = String(equipmentId);
      editSelectedExtras((prev) => ({ ...prev, [key]: true }));
      editExtrasQty((prev) => ({ ...prev, [key]: quantity }));
      editExtrasPrice((prev) => ({ ...prev, [key]: sellPrice }));
    } else {
      // Extras list not loaded yet (e.g. no DJ/date picked): keep it as a
      // row on this enquiry so it is still saved with the booking.
      const newExtra: CustomExtra = {
        tempId: `custom-${Date.now()}`,
        equipment_id: equipmentId,
        name: addEquipForm.name,
        sell_price: sellPrice,
        cost_price: Number(addEquipForm.cost_price) || 0,
        quantity,
        notes: "",
        rig_notes: "",
      };
      editCustomExtras((prev) => [...prev, newExtra]);
    }
    setAddEquipModalOpen(false);
    resetAddEquipForm();
    toast.success("Equipment added to Packages → Equipment and this enquiry");
  };

  const initialValues: EnquiryFormValues = {
    name: "",
    address: "",
    email: "",
    number: "",
    venue: "",
    eventDate: "",
    endTime: "",
    startTime: "",
    dj: { id: "", name: "" },
    eventType: "",
    depositAmount: "",
    notes: "",
    tellMeMore: "",
  };

  return (
    <>
      <Formik
        innerRef={formikRef}
        initialValues={initialValues}
        validationSchema={validationSchema}
        validateOnChange={true}
        validateOnBlur={true}
        onSubmit={async (values, { setSubmitting }) => {
          setSubmitting(true);
          const eventDate = values.eventDate
            ? dayjs(values.eventDate).format("DD-MM-YYYY")
            : packageParams.event_date || dayjs().format("DD-MM-YYYY");

          const djName = values.dj?.name || "";
          const parsedDjId =
            values.dj?.id === "" || values.dj?.id == null ? null : Number(values.dj.id);
          const djId = Number.isFinite(parsedDjId) ? parsedDjId : null;
          const djPackageName = packageData?.data?.equipments?.package_name || packageParams.package_name || "";
          // What USR pays the DJ (matches Laravel's dj-cost-price-for-event, which
          // reads the package's cost_price) — NOT sell_price, which is what the
          // client is billed and is already used as `basePrice` in the total above.
          const djCost = Number(bookedPackagePrice?.cost ?? packageData?.data?.equipments?.cost_price ?? 0);

          type EquipmentPayloadItem = {
            equipment_id: number;
            sell_price: number;
            cost_price: number;
            quantity: number;
            total_price: number;
            price_added_to_bill: number;
          };
          type ExtrasPayloadItem = { equipment_id: number; sell_price: number; quantity: number; notes: string | null };
          type RigNotesItem = { equipment_id: number; rig_notes: string | null };
          const equipment_data: EquipmentPayloadItem[] = [];
          const rig_notes_data: RigNotesItem[] = [];

          const pkgEquip = (packageData?.data?.equipments?.package_user_equipments ?? []) as PackageUserEquipment[];
          for (const it of pkgEquip) {
            const equipment = it.equipment ?? null;
            const id = it.equipment_id ?? equipment?.id ?? it.id;
            const key = id != null ? String(id) : null;
            if (key && selectedPackageEquipments[key]) {
              const override = extrasOverrides[key];
              const basicQty = Number(it.quantity ?? 1);
              const qty = Number(packageEquipmentQty[key] ?? basicQty);
              const unit = Number(packageEquipmentPrice[key] ?? equipment?.sell_price ?? 0);
              // Only the quantity edited ABOVE the DJ package's bundled
              // default is billable — matches Laravel's
              // calculatePriceAddedToBill for Basics rows. `total_price`
              // still reflects the full line value (unit × edited qty),
              // same semantics as Laravel's event_package.total_price.
              const billedQty = Math.max(0, qty - basicQty);
              // No `notes` field here, matching Laravel exactly:
              // NewEnquiryController's equipmentData (Basics) loop never sets
              // event_package.notes, only rig_notes — notes is Extras-only in
              // both the create and update paths.
              equipment_data.push({
                equipment_id: Number(id),
                sell_price: unit,
                cost_price: Number(equipment?.cost_price ?? 0),
                quantity: qty,
                total_price: unit * qty,
                price_added_to_bill: unit * billedQty,
              });
              // Same fallback as the live rigNotesList computation above — without
              // it, a Basics item relying on the equipment's own default rig note
              // (no manual override) never got saved onto the confirmed event's
              // own event_package.rig_notes at all.
              rig_notes_data.push({
                equipment_id: Number(id),
                rig_notes: (override?.rig_notes ?? equipment?.rig_notes)?.trim() || null,
              });
            }
          }

          const extra_data: ExtrasPayloadItem[] = [];
          const extras = (packageData?.data?.extras ?? []) as ExtraItem[];
          for (const ex of extras) {
            if (ex.id != null && selectedExtras[String(ex.id)]) {
              const override = extrasOverrides[String(ex.id)];
              const extKey = String(ex.id);
              extra_data.push({
                equipment_id: Number(ex.id),
                sell_price: Number(extrasPrice[extKey] ?? ex.sell_price ?? 0),
                quantity: Number(extrasQty[extKey] ?? 1),
                notes: (override?.notes ?? (ex as ExtraItem & { notes?: string }).notes)?.trim() || null,
              });
              rig_notes_data.push({
                equipment_id: Number(ex.id),
                rig_notes: (override?.rig_notes ?? ex.rig_notes)?.trim() || null,
              });
            }
          }

          // Include custom extras
          for (const ex of customExtras) {
            if (ex.selected === false) continue;
            if (ex.equipment_id) {
              extra_data.push({
                equipment_id: ex.equipment_id,
                sell_price: ex.sell_price,
                quantity: ex.quantity,
                notes: ex.notes?.trim() || null,
              });
              rig_notes_data.push({
                equipment_id: ex.equipment_id,
                rig_notes: ex.rig_notes?.trim() || null,
              });
            }
          }

          const clientName = showNameInput
            ? values.name
            : clientDetails?.name ||
              clientOptionsData?.find((c) => String(c.id) === String(clientId))?.name ||
              values.name;

          const payload = {
            name: clientName,
            email: values.email,
            contact_number: values.number,
            address: values.address,
            event_date: eventDate,
            start_time: parseTimeTo24(values.startTime),
            end_time: parseTimeTo24(values.endTime),
            deposit_amount: Number(values.depositAmount) || 0,
            venue_id:
              values.venue && String(values.venue).match(/^\d+$/)
                ? Number(values.venue)
                : undefined,
            new_venue_name:
              values.venue && !String(values.venue).match(/^\d+$/) ? String(values.venue) : "",
            event_details: values.tellMeMore || values.notes || "",
            dj_id: djId,
            dj_name: djName,
            dj_package_name: djPackageName,
            event_type: values.eventType || null,
            total_cost: Number(totalPrice) || 0,
            dj_cost: djCost,
            equipment_data,
            extra_data,
            rig_notes_data,
            is_new_client: showNameInput ? true : false,
            client_id: !showNameInput && clientId ? Number(clientId) : undefined,
          };

          try {
            if (editId) {
              await updateEnquiry.mutateAsync({ id: editId, body: payload });
              saveSucceededRef.current = true;
              setPackageEdited(false);
              toast.success("Enquiry updated");
              // Stay on this edit page with the form as-is instead of
              // navigating back to the Open Enquiry list — the user wants to
              // keep working on the same enquiry after saving.
            } else {
              const response = await createEnquiry.mutateAsync(payload);
              const newId =
                (response as { id?: unknown })?.id ??
                (response as { data?: { id?: unknown } })?.data?.id ??
                (response as { event?: { id?: unknown } })?.event?.id;
              if (newId) {
                saveSucceededRef.current = true;
                setPackageEdited(false);
                lastEnquiryIdRef.current = String(newId);
                // Without this, the page stays in "new enquiry" mode after a
                // successful save — the button keeps saying "Save" instead of
                // switching to "Update", and re-submitting creates a second,
                // duplicate enquiry instead of editing the one just made.
                router.replace(`/enquiry?select=${newId}`);
              }
            }
          } catch (err) {
            console.error(err);
          } finally {
            setSubmitting(false);
          }
        }}
      >
        {({ values, errors, touched, setFieldValue, setValues, isSubmitting, dirty, submitForm }) => {
          let djError: string | undefined;
          if (typeof errors.dj === "string") {
            djError = errors.dj;
          } else if (errors.dj && typeof (errors.dj as { name?: unknown }).name === "string") {
            djError = (errors.dj as { name?: string }).name;
          } else {
            djError = undefined;
          }

          const handleSendQuote = async () => {
            setSendQuoteLoading(true);
            try {
              // Always save first, as Laravel's Send Quote does, so the quote
              // matches exactly what's on screen. Previously it only saved when
              // Formik was dirty, which missed package-only changes.
              saveSucceededRef.current = false;
              await submitForm();
              const id = lastEnquiryIdRef.current ?? editId;
              if (!saveSucceededRef.current || !id) {
                toast.error("Couldn't save the enquiry, so the quote wasn't sent. Please check the form and try again.");
                return;
              }

              const data = await fetchEmailTemplate(id, "SEND QUOTE-OPEN");
              const rawTemplate = (data as { email?: { subject?: string; body?: string; [k: string]: unknown } } | null)?.email ?? null;
              // Substitute the deposit placeholder with what's actually in the
              // form right now, so the compose box shows the real amount
              // instead of the literal "{--amount--}" token before sending.
              const depositAmount = Number(values.depositAmount) || 0;
              const template = rawTemplate
                ? { ...rawTemplate, body: String(rawTemplate.body ?? "").replace("{--amount--}", `£${depositAmount}`) }
                : rawTemplate;
              setSendQuoteData({
                template,
                companies: (data as { companies?: unknown } | null)?.companies ?? null,
                eventId: id,
              });
              setSendQuoteOpen(true);
            } catch {
              toast.error("Failed to load email template");
            } finally {
              setSendQuoteLoading(false);
            }
          };

          // At a Glance — the scrolling body of the summary panel. The Rig List
          // The Name and Venue fields hold either a dropdown id (when picked from
          // the list) or free text (when entered via "Add new"), so the print
          // sheet has to map an id back to its label — otherwise a selected
          // client prints as a bare row id.
          const printClientName =
            clientOptionsData?.find((c) => String(c.id) === String(values.name))?.name ??
            values.name;
          const printVenueName =
            venueDropdownName?.find((v) => String(v.id) === String(values.venue))?.venue ??
            values.venue;

          // At a Glance + Rig List — the scrolling body of the summary panel.
          const renderSummaryContent = () => (
            <div className="p-6 space-y-3">
              <div className="bg-gradient-to-br from-slate-50 to-slate-100 rounded-xl p-4 border border-slate-200">
                <Spin spinning={isPackageLoading}>
                  <div className="space-y-2">
                    {equipmentList.length ? (
                      equipmentList.map((r, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <SquareCheckBig size={14} className="text-primary flex-shrink-0 mt-0.5" />
                          <div>
                            <p className="font-medium text-sm text-gray-900">{r.qty > 1 ? `${r.qty}x ` : ""}{r.name}</p>
                            {r.notes && (
                              <p
                                className="text-xs text-gray-500 italic mt-0.5 whitespace-pre-line"
                                dangerouslySetInnerHTML={{ __html: r.notes }}
                              />
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-gray-500 py-2">No items selected</p>
                    )}
                    <div className="pt-3 flex justify-center">
                      <div className="rounded-xl bg-primary px-6 py-2 text-xl font-semibold text-white text-center min-w-[110px]">
                        {"£" + (Number(totalPrice) || 0).toLocaleString()}
                      </div>
                    </div>
                  </div>
                </Spin>
              </div>

              {/* Rig List — plain toggle row when collapsed; the boxed panel
                  only mounts once expanded, so no empty box lingers. Stays
                  inside the panel's own scroll area (rather than being pinned as
                  a footer) because this is the layout already signed off — the
                  cropping it used to suffer from was a height bug, not a
                  placement one, and is fixed on the `aside` below. */}
              <div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 text-sm font-medium text-primary"
                    onClick={() => setCardsOpen((s) => ({ ...s, rigList: !s.rigList }))}
                    aria-expanded={cardsOpen.rigList}
                  >
                    Rig List
                    <Plus size={15} className={`transition-transform duration-300 ${cardsOpen.rigList ? "rotate-45" : ""}`} />
                  </button>
                </div>
                {cardsOpen.rigList && (
                  <Spin spinning={isPackageLoading}>
                    <div className="mt-2 text-sm text-gray-700 space-y-3">
                      {rigNotesList.length ? (
                        rigNotesList.map((r, idx) => (
                          <div key={idx} className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <SquareCheckBig size={14} className="text-primary shrink-0" />
                              <p className="font-semibold text-gray-900 leading-tight">{r.qty > 1 ? `${r.qty}x ` : ""}{r.name}</p>
                            </div>
                            <p className="pl-6 text-[11px] text-gray-500 leading-snug whitespace-pre-line" dangerouslySetInnerHTML={{ __html: r.rig_notes ?? "" }} />
                            {/* Additional notes shown here too, not just in the
                                summary panel above — a deliberate change so the
                                rig list carries everything the crew needs. */}
                            {r.notes && (
                              <p
                                className="pl-6 text-[11px] italic text-gray-500 leading-snug whitespace-pre-line"
                                dangerouslySetInnerHTML={{ __html: `Notes: ${r.notes}` }}
                              />
                            )}
                          </div>
                        ))
                      ) : (
                        <p className="text-[11px] text-gray-500 py-2">No rig notes</p>
                      )}
                    </div>
                  </Spin>
                )}
              </div>
            </div>
          );

          return (
            <Form>
              <div className="mt-8 max-sm:mt-0 space-y-6">
                {/* Header row. Was gated on `lg` (1024px), which is the
                    sidebar's rail/drawer pivot — a sensible threshold for that,
                    but unrelated to how wide THIS row actually is. Title + four
                    buttons only needs ~600px, so anywhere from ~700px up (a
                    971px iPad Mini portrait included) it was stacking into two
                    lines with the button row visibly not using half the
                    available width — correct-but-cramped only below `md`
                    (768px), comfortably one row above it. */}
                <div className="flex flex-col gap-3 justify-between md:flex-row md:items-center">
                  <div className="flex items-center gap-3">
                    <MobileMenuButton />
                    <BackLink />
                    <h2 className="themeH1">{editId ? "Edit Enquiry" : "New Enquiry"}</h2>
                    {/* Phone: ⋮ opens the package summary straight away; the
                        toolbar keeps Save and Send Quote. No Print on a phone. */}
                    <div className="ml-auto">
                      <MobileMoreButton
                        label="Show summary"
                        onClick={() => setMobileSummaryOpen((v) => !v)}
                      />
                    </div>
                  </div>
                  {/* `flex-wrap` alone left an orphaned ⋮ button stranded on its
                      own second line at phone widths — Save/Print/Send Quote
                      fill row one and there's no room left, so the fourth
                      button wraps completely alone rather than the row
                      breaking evenly. A 2-column grid below `sm` places all
                      four buttons as two even rows (Save+Print, Send
                      Quote+⋮) instead; from `sm` up it's the original
                      single-row wrap. */}
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap md:justify-end">
                    <Button
                      type="default"
                      icon={<Save size={14} />}
                      htmlType="submit"
                      loading={isSubmitting}
                      disabled={(!dirty && !packageEdited) || isSubmitting}
                    >
                      {editId ? "Update" : "Save"}
                    </Button>
                    {/* Prints the enquiry as it stands — every form field plus the
                        package and rig notes. (This used to call a bare
                        `window.print()`, which hit the old
                        `body * { visibility: hidden }` rule and sent a blank
                        sheet every time: the `#print-section` it revealed was
                        never rendered by anything.) */}
                    <Button
                      type="default"
                      icon={<Printer size={14} />}
                      onClick={() => setPrintMode("enquiry")}
                      className="max-sm:hidden!"
                    >
                      Print
                    </Button>
                    <Button
                      type="primary"
                      icon={<Send size={14} />}
                      loading={sendQuoteLoading}
                      onClick={handleSendQuote}
                    >
                      Send Quote
                    </Button>
                    {/* Opens the summary (only has anything to show once a DJ
                        is picked). At `xl` it toggles the docked side panel;
                        below that the same button opens the off-canvas drawer.
                        The viewport test lives in the handler rather than in
                        two separate buttons so there is one control with one
                        aria-label, and it is safe in a click handler because
                        that only ever runs on the client. */}
                    <Button
                      type="default"
                      htmlType="button"
                      onClick={() => {
                        const isDesktop = window.matchMedia("(min-width: 1280px)").matches;
                        if (isDesktop) setShowSummaryDrawer((v) => !v);
                        else setMobileSummaryOpen((v) => !v);
                      }}
                      aria-label={showSummaryDrawer ? "Hide summary" : "Show summary"}
                      className="max-sm:hidden!"
                    >
                      <MoreVertical size={14} />
                    </Button>
                  </div>
                </div>

                {/* Flex rather than a 12-column grid — see the matching comment
                    on the Open Enquiry page. The panel width the two pages share
                    falls between two grid steps, so both state it directly. */}
                <div className="flex flex-col xl:flex-row gap-6">
                <div className="flex-1 min-w-0 space-y-6">

                    {/* Enquiry Details card — collapsible */}
                    <Card variant="white" className="p-0 overflow-hidden">
                      <div className="flex items-center justify-between bg-primary px-6 max-sm:px-4 h-[60px] text-white">
                        <h3 className="font-medium">Enquiry Details</h3>
                        <button
                          type="button"
                          className="text-white/80 hover:text-white transition-colors"
                          aria-label={cardsOpen.enquiryDetails ? "Collapse enquiry details" : "Expand enquiry details"}
                          onClick={() => setCardsOpen((s) => ({ ...s, enquiryDetails: !s.enquiryDetails }))}
                        >
                          {cardsOpen.enquiryDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </div>
                      <div
                        className="transition-all duration-300 ease-in-out overflow-hidden"
                        style={{
                          maxHeight: cardsOpen.enquiryDetails ? 6000 : 0,
                          opacity: cardsOpen.enquiryDetails ? 1 : 0,
                        }}
                        aria-hidden={!cardsOpen.enquiryDetails}
                      >
                        {/* Capped to the same total content height as Starting Package
                            and Extras below (their cap + outer padding + column-header
                            row ≈ 480px too), so the three cards read as equal height.
                            This div's own py-5 padding counts toward the 480 budget,
                            unlike theirs which sits outside the capped list — hence the
                            slightly different number for the same visual result.

                            The cap is `lg:`-only. That "three equal-height cards" goal
                            only means anything on a wide screen where they sit as peers;
                            below `lg` the fields stack single-column and the same cap
                            turns into a 480px scroll window nested inside an already-
                            scrolling page. That nesting is the root cause of the dropdown
                            bug: an open Select is positioned against this scroller, so
                            scrolling it moves the field while the popup — whose
                            containing block resolves to an ancestor OUTSIDE this div, so
                            `overflow-y-auto` never clips it — floats free over the page
                            header. No inner scroller on mobile, no escape: the card just
                            grows to its natural height and the page scrolls normally. */}
                        {/* Phone: less side padding so the fields get more of the width. */}
                        <div className="lg:max-h-[480px] lg:overflow-y-auto no-scrollbar space-y-6 px-6 py-5 max-sm:px-4 max-sm:py-4">
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            {/* Left sub-column. `pr-4 border-r` is the divider
                                between this and the right sub-column — but it
                                had no `md:` prefix, so once the grid above drops
                                to one column (below `md`) there's no right
                                column beside it any more and the vertical line +
                                16px of dead padding were left stranded, cutting
                                across the middle of the stacked Name/Address/
                                Email fields. Scoped to `md:` so it only appears
                                once there's actually a second column to divide
                                from. */}
                            <div className="space-y-4 md:pr-4 md:border-r md:border-[#CCCCCC]">
                              {/* Always one row, at every width — the select
                                  (`flex-1 min-w-0`) is what shrinks to make
                                  room, and the button is `shrink-0` at its own
                                  natural content width (icon + "Add new") so
                                  it never gets squeezed. That's narrower than
                                  the old fixed `w-[150px]`, which is exactly
                                  what gives the select the room it needs to
                                  stay on the same row on a phone instead of
                                  being forced down to an unreadable width. */}
                              <div className="flex gap-2 items-end">
                                {showNameInput ? (
                                  <Field name="name">
                                    {(fieldProps: FieldProps) => (
                                      <Input
                                        {...fieldProps.field}
                                        label="Name"
                                        placeholder="Enter name"
                                        className="bg-secondary-100"
                                        error={touched.name ? (errors.name as string | undefined) : undefined}
                                        required
                                      />
                                    )}
                                  </Field>
                                ) : (
                                  <div className="flex-1 min-w-0">
                                    <label className="mb-1 block text-xs">Name</label>
                                    <AntSelect
                                      className="h-10 w-full"
                                      // Every dropdown/date-picker in this card scrolls inside its
                                      // own `max-h-[480px] overflow-y-auto` region (see that div,
                                      // above), not the window. AntD's default `getPopupContainer`
                                      // portals the popup straight to <body>, positioned once at
                                      // open time — it never re-anchors to a LOCAL scroll
                                      // container the way it does to window scroll/resize, so
                                      // scrolling this card's own content left the field behind
                                      // while the popup stayed exactly where it first opened
                                      // (reading as "stuck floating near the top of the screen").
                                      // Rendering it inside its own immediate parent instead makes
                                      // it a normal in-flow child of the SAME scrolling container,
                                      // so it moves and clips with the field the way it would
                                      // if this were a bare unscrolled page. Applied to all 5
                                      // Select/DatePicker fields in this card, not just this one.
                                      getPopupContainer={(trigger) => trigger.parentElement}
                                      placeholder="Select Name"
                                      showSearch
                                      allowClear
                                      optionFilterProp="label"
                                      disabled={isSubmitting}
                                      value={clientId != null ? String(clientId) : (values.name ? String(values.name) : undefined)}
                                      onChange={(val) => {
                                        const selectedId = val ?? "";
                                        setClientId(selectedId ? Number(selectedId) : null);
                                        setFieldValue("name", String(selectedId));
                                      }}
                                      options={clientOptionsData?.map((opt) => ({
                                        label: opt.name,
                                        value: String(opt.id),
                                      }))}
                                    />
                                  </div>
                                )}
                                <Button
                                  type="primary"
                                  // `shrink-0`: the row is always `flex` now
                                  // (never `flex-col`), so the old `self-start`
                                  // (a column-direction fix, meaningless once
                                  // the parent is a row) is gone. No explicit
                                  // width — the button sizes to its own
                                  // content (icon + "Add new") at every width,
                                  // and `shrink-0` stops it from being
                                  // squeezed narrower than that; the select
                                  // beside it (`flex-1 min-w-0`) is what
                                  // absorbs the crunch on a narrow phone.
                                  className="shrink-0 h-10! text-xs!"
                                  icon={<PlusIcon size={14} />}
                                  onClick={() => {
                                    setShowNameInput((v) => !v);
                                    if (!showNameInput) {
                                      setClientId(null);
                                      setFieldValue("name", "");
                                      setFieldValue("address", "");
                                      setFieldValue("email", "");
                                      setFieldValue("number", "");
                                    } else {
                                      const firstOption = clientDropdownName?.[0];
                                      const id = firstOption ? Number(firstOption.id) : null;
                                      setValues({ ...values, name: id ? String(id) : values.name, address: values.address, email: values.email, number: values.number });
                                      if (id) setClientId(id);
                                    }
                                  }}
                                >
                                  {showNameInput ? "Select Client" : "Add new"}
                                </Button>
                              </div>
                              <Field name="address">
                                {(fieldProps: FieldProps) => (
                                  <Input
                                    {...fieldProps.field}
                                    label="Address"
                                    value={values.address}
                                    onChange={fieldProps.field.onChange}
                                    placeholder="Enter address"
                                    className="bg-secondary-100"
                                    disabled={isSubmitting}
                                    error={touched.address ? (errors.address as string | undefined) : undefined}
                                  />
                                )}
                              </Field>
                              <Field name="email">
                                {(fieldProps: FieldProps) => (
                                  <Input
                                    {...fieldProps.field}
                                    label="Email Address"
                                    type="email"
                                    placeholder="Enter email"
                                    className="bg-secondary-100"
                                    disabled={isSubmitting}
                                    error={touched.email ? (errors.email as string | undefined) : undefined}
                                    required
                                    value={values.email}
                                    onChange={fieldProps.field.onChange}
                                  />
                                )}
                              </Field>
                              <Field name="number">
                                {(fieldProps: FieldProps) => {
                                  const { field, form } = fieldProps;
                                  return (
                                    <Input
                                      {...field}
                                      label="Number"
                                      type="tel"
                                      inputMode="numeric"
                                      pattern="[0-9\s\-\+\(\)]*"
                                      value={values.number}
                                      placeholder="Enter contact number"
                                      className="bg-secondary-100"
                                      disabled={isSubmitting}
                                      error={touched.number ? (errors.number as string | undefined) : undefined}
                                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                        const value = e.target.value;
                                        if (/^[0-9\s\-\+\(\)]*$/.test(value) || value === "") {
                                          form.setFieldValue("number", value);
                                        }
                                      }}
                                      required
                                    />
                                  );
                                }}
                              </Field>
                                                            <Field name="venue">
                                {(fieldProps: FieldProps) => (
                                  <div className="space-y-1">
                                    <div className="flex gap-2 items-end">
                                      {showVenueInput ? (
                                        <Input
                                          {...fieldProps.field}
                                          label="Venue"
                                          placeholder="Enter venue name"
                                          className="bg-secondary-100"
                                          error={touched.venue ? (errors.venue as string | undefined) : undefined}
                                          required
                                        />
                                      ) : (
                                        <div className="flex-1 min-w-0">
                                          <label className="mb-1 block text-xs">Venue</label>
                                          <AntSelect
                                            className="h-10 w-full"
                                            getPopupContainer={(trigger) => trigger.parentElement}
                                            placeholder="Select a venue"
                                            showSearch
                                            allowClear
                                            optionFilterProp="label"
                                            disabled={isSubmitting}
                                            value={fieldProps.field.value ? String(fieldProps.field.value) : undefined}
                                            onChange={(val) => setFieldValue("venue", val ?? "")}
                                            options={venueDropdownName?.map((venue) => ({
                                              label: venue.venue,
                                              value: String(venue.id),
                                            }))}
                                          />
                                          {touched.venue && errors.venue && (
                                            <div className="text-red-500 text-xs mt-1">{errors.venue}</div>
                                          )}
                                        </div>
                                      )}
                                      <Button
                                        type="primary"
                                        className="h-10! w-auto! text-xs!"
                                        // AntD's own middle-size CSS (injected via cssinjs) sets a
                                        // 32px height that the h-10! Tailwind class doesn't reliably
                                        // win against depending on style-tag injection order — this
                                        // button ended up visibly shorter than the 40px Input/Select
                                        // beside it. An inline style always wins, so force it here.
                                        style={{ height: 40 }}
                                        icon={<PlusIcon size={14} />}
                                        onClick={() => {
                                          setShowVenueInput((v) => !v);
                                          if (!showVenueInput) {
                                            setFieldValue("venue", "");
                                          } else {
                                            setFieldValue(
                                              "venue",
                                              venueDropdownName?.[0]?.id != null
                                                ? String(venueDropdownName[0].id)
                                                : "",
                                            );
                                          }
                                        }}
                                      >
                                        {showVenueInput ? "Select Venue" : "Add venue"}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </Field>
                            </div>

                            {/* Right sub-column. Phone: the two 2-up rows below flatten
                                (`max-sm:contents`) and `max-sm:order-*` sets the
                                mobile design's order — Event Date, Start Time,
                                End Time, then Deposit Amount. */}
                            <div className="flex h-full flex-col gap-4">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-sm:order-1">
                                <Field name="dj">
                                  {(fieldProps: FieldProps) => {
                                    // One option per (DJ, package) combo — a DJ with several
                                    // packages (Wedding, Basic, Destination Wedding) gets one
                                    // row per package rather than silently defaulting to
                                    // package_users[0]. Composite value since dj.id alone is
                                    // no longer unique per option.
                                    const djPackageOptions = (djOptionsData ?? []).flatMap((dj) => {
                                      const packages = dj.package_users ?? [];
                                      if (packages.length === 0) {
                                        return [{ label: `${dj.name} ()`, value: `${dj.id}::` }];
                                      }
                                      return packages.map((p: { id: string; package_name: string }) => ({
                                        label: `${dj.name} (${p.package_name})`,
                                        value: `${dj.id}::${p.package_name}`,
                                      }));
                                    });
                                    // Truthy check, not just != null: values.dj defaults to
                                    // { id: "", name: "" } on a fresh enquiry, and "" != null
                                    // is true, so the old check built the literal string "::"
                                    // with nothing on either side of it and showed that in
                                    // the box before any DJ was picked.
                                    const selectedValue =
                                      values.dj?.id
                                        ? `${values.dj.id}::${packageParams.package_name ?? ""}`
                                        : undefined;
                                    return (
                                    <div className="space-y-1">
                                      <label className="mb-1 block text-xs">Select DJ</label>
                                      <AntSelect
                                        className="h-10 w-full"
                                        getPopupContainer={(trigger) => trigger.parentElement}
                                        placeholder="Choose DJ"
                                        showSearch
                                        allowClear
                                        optionFilterProp="label"
                                        disabled={isSubmitting}
                                        loading={isPackageLoading}
                                        value={selectedValue}
                                        onChange={(val) => {
                                          const [djIdPart, packageNamePart] = (val ?? "").split("::");
                                          const value = Number(djIdPart);
                                          const selectedDj = djOptionsData?.find((item) => item.id === value);
                                          const eventDateFormatted =
                                            packageParams.event_date ||
                                            (values.eventDate
                                              ? dayjs(values.eventDate).format("DD-MM-YYYY")
                                              : dayjs().format("DD-MM-YYYY"));
                                          // A user-driven DJ change (as opposed to the edit
                                          // page hydrating packageParams.staff from the saved
                                          // enquiry) means: default the newly-picked DJ's
                                          // Starting Package to fully checked, same as the
                                          // fresh-enquiry flow. See the packageData effect for
                                          // the other half of this fix.
                                          djManuallyChangedRef.current = true;
                                          setPackageParams((prev) => ({
                                            ...prev,
                                            staff: selectedDj?.id ?? null,
                                            package_name: packageNamePart ?? "",
                                            event_date: eventDateFormatted,
                                          }));
                                          setFieldValue("dj", selectedDj ?? null);
                                        }}
                                        options={djPackageOptions}
                                      />
                                      {touched.dj && !!djError && (
                                        <div className="text-red-500 text-xs mt-1">{djError}</div>
                                      )}
                                    </div>
                                    );
                                  }}
                                </Field>
                                <Field name="eventType">
                                  {(fieldProps: FieldProps) => (
                                    <div className="space-y-1">
                                      <label className="mb-1 block text-xs">Event Type</label>
                                      <AntSelect
                                        className="h-10 w-full"
                                        getPopupContainer={(trigger) => trigger.parentElement}
                                        placeholder="Select event type"
                                        allowClear
                                        disabled={isSubmitting}
                                        value={fieldProps.field.value || undefined}
                                        onChange={(val) => {
                                          setFieldValue("eventType", val ?? "");
                                          // Wedding Reception always defaults to a
                                          // £1000 deposit; every other type leaves
                                          // the box for staff to fill in themselves.
                                          if (val === "Wedding Reception") {
                                            setFieldValue("depositAmount", 1000);
                                          }
                                        }}
                                        options={EVENT_TYPES.map((type) => ({ label: type, value: type }))}
                                      />
                                    </div>
                                  )}
                                </Field>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-sm:contents">
                                <Field name="eventDate">
                                  {() => (
                                    <div className="space-y-1 max-sm:order-2">
                                      <label className="mb-1 block text-xs">Event Date <span className="text-red-500">*</span></label>
                                      <DatePicker
                                        className="h-10 w-full"
                                        // DatePicker's type is stricter than Select's here —
                                        // it wants HTMLElement, not HTMLElement | null — even
                                        // though parentElement is always present in practice
                                        // for a mounted trigger. Non-null assertion, not a
                                        // fallback: a genuinely missing parent would mean the
                                        // trigger itself isn't in the DOM, which this callback
                                        // can't be invoked for.
                                        getPopupContainer={(trigger) => trigger.parentElement!}
                                        placeholder="DD/MM/YYYY"
                                        format="DD/MM/YYYY"
                                        disabled={isPackageLoading || isSubmitting}
                                        value={values.eventDate ? dayjs(values.eventDate) : null}
                                        onChange={(val) => {
                                          const iso = val ? val.toISOString() : "";
                                          const formatted = val ? val.format("DD-MM-YYYY") : "";
                                          setFieldValue("eventDate", iso);
                                          // Overbooking isn't re-evaluated here directly — this
                                          // just changes packageParams.event_date, which
                                          // re-fetches packageData with fresh booked_quantity
                                          // figures for the new date; the effect below runs the
                                          // check once that arrives.
                                          setPackageParams((prev) => ({ ...prev, event_date: formatted }));
                                        }}
                                      />
                                      {touched.eventDate && errors.eventDate && (
                                        <div className="text-red-500 text-xs mt-1">{errors.eventDate as string}</div>
                                      )}
                                    </div>
                                  )}
                                </Field>
                                <Field name="depositAmount">
                                  {(fieldProps: FieldProps) => (
                                    <div className="space-y-1 max-sm:order-5">
                                      <Input
                                        {...fieldProps.field}
                                        label="Deposit Amount"
                                        type="number"
                                        className="bg-secondary-100"
                                        placeholder="0"
                                        disabled={isSubmitting}
                                        error={touched.depositAmount ? (errors.depositAmount as string | undefined) : undefined}
                                      />
                                    </div>
                                  )}
                                </Field>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-sm:contents">
                                <Field name="startTime">
                                  {(fieldProps: FieldProps) => (
                                    <div className="space-y-1 max-sm:order-3">
                                      <Input
                                        {...fieldProps.field}
                                        label="Start Time"
                                        type="text"
                                        className="bg-secondary-100"
                                        placeholder="e.g. 7am, 7:30pm or 07:00"
                                        disabled={isSubmitting}
                                        error={touched.startTime ? (errors.startTime as string | undefined) : undefined}
                                        value={fieldProps.field.value}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFieldValue("startTime", e.target.value)}
                                        onBlur={(e: React.FocusEvent<HTMLInputElement>) => setFieldValue("startTime", parseTimeTo24(e.target.value))}
                                      />
                                    </div>
                                  )}
                                </Field>
                                <Field name="endTime">
                                  {(fieldProps: FieldProps) => (
                                    <div className="space-y-1 max-sm:order-4">
                                      <Input
                                        {...fieldProps.field}
                                        label="End Time"
                                        type="text"
                                        className="bg-secondary-100"
                                        placeholder="e.g. 7am, 7:30pm or 19:30"
                                        disabled={isSubmitting}
                                        error={touched.endTime ? (errors.endTime as string | undefined) : undefined}
                                        value={fieldProps.field.value}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFieldValue("endTime", e.target.value)}
                                        onBlur={(e: React.FocusEvent<HTMLInputElement>) => setFieldValue("endTime", parseTimeTo24(e.target.value))}
                                      />
                                    </div>
                                  )}
                                </Field>
                              </div>
                              <Field name="tellMeMore">
                                {(fieldProps: FieldProps) => (
                                  <div className="flex flex-1 flex-col space-y-1 max-sm:order-6">
                                    <label className="mb-1 block text-xs">Tell me more</label>
                                    <textarea
                                      {...fieldProps.field}
                                      className="min-h-[72px] w-full flex-1 rounded-xl border border-gray-200 bg-secondary-100 px-3 py-2 text-sm outline-none"
                                      placeholder="Additional information about the enquiry"
                                    />
                                    {touched.tellMeMore && errors.tellMeMore && (
                                      <div className="text-red-500 text-xs">{errors.tellMeMore}</div>
                                    )}
                                  </div>
                                )}
                              </Field>
                            </div>
                          </div>
                        </div>
                      </div>
                    </Card>

                    {/* Starting Package */}
                    <Card variant="white" className="p-0 overflow-hidden border border-primary/30">
                      <div className="flex items-center justify-between bg-primary px-6 max-sm:px-4 h-[60px] text-white">
                        <h3 className="font-medium">Starting Package</h3>
                        <button
                          type="button"
                          className="text-white/80 hover:text-white transition-colors"
                          aria-label={cardsOpen.startingPackage ? "Collapse" : "Expand"}
                          onClick={() => setCardsOpen((s) => ({ ...s, startingPackage: !s.startingPackage }))}
                        >
                          {cardsOpen.startingPackage ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </div>
                      <div
                        className="transition-all duration-300 ease-in-out overflow-hidden"
                        style={{
                          maxHeight: cardsOpen.startingPackage ? 6000 : 0,
                          paddingTop: cardsOpen.startingPackage ? 20 : 0,
                          paddingBottom: cardsOpen.startingPackage ? 20 : 0,
                          opacity: cardsOpen.startingPackage ? 1 : 0,
                        }}
                        aria-hidden={!cardsOpen.startingPackage}
                      >
                        <Spin spinning={isPackageLoading}>
                        <div className="px-6 max-sm:px-4 text-sm text-gray-700">
                          {/* Every column here is a `w-N/12` fraction of its row,
                              which is exactly what made this unreadable on a
                              phone: at a 375px screen the whole row (minus the
                              card's own `px-6`) is ~280px, so 12ths of that put
                              the item name at ~140px — wrapping three lines
                              deep — and left the four number/notes columns at
                              10-45px each, barely wider than their own input
                              boxes.

                              `min-w-[680px]` inside an `overflow-x-auto` wrapper
                              is the same fix as every other wide table in this
                              app (see components/DataTable.tsx): the fractional
                              widths now resolve against a fixed 680px instead of
                              the viewport, so the columns keep their original,
                              legible proportions and a phone scrolls sideways to
                              see the rest — same table, same design, nothing
                              redrawn. Header and rows share one scroller so they
                              can't drift out of alignment with each other. */}
                          <div className="overflow-x-auto no-scrollbar">
                          <div className="min-w-[680px]">
                          <div className="mb-2 flex items-center text-xs text-gray-500">
                            <span className="w-6/12">Basics</span>
                            <span className="w-2/12 text-center">Unit Price</span>
                            <span className="w-1/12 text-center">Qty</span>
                            <span className="w-1/12 text-center">Price</span>
                            <span className="w-2/12 text-center">Notes</span>
                          </div>
                          {/* Same scroll cap as Enquiry Details and Extras, so the
                              three cards read as equal height. */}
                          {/* Same `lg:`-only cap as Enquiry Details above — a
                              480/420px scroll window nested inside an already-
                              scrolling page is a mobile-only problem, and the
                              "equal-height cards" goal it serves only applies on a
                              wide screen. */}
                          <div className="lg:max-h-[420px] lg:overflow-y-auto no-scrollbar space-y-2">
                            {packageData?.data?.equipments?.package_user_equipments?.map(
                              (item: PackageUserEquipment, idx: number) => {
                                const equipment = item.equipment ?? null;
                                const id = item.equipment_id ?? equipment?.id ?? item.id ?? `pkg-${idx}`;
                                const key = String(id);
                                // Unit price is editable (matches Laravel's
                                // dblclick-to-edit sell price field) so staff
                                // can apply a discount per line item — missing
                                // key falls back to the equipment's catalog price.
                                const unitPrice = Number(packageEquipmentPrice[key] ?? equipment?.sell_price ?? 0);
                                // The DJ package bundles `basicQty` of this item for
                                // free; staff can bump the Qty box higher (matches
                                // Laravel's editable spinner), and only the excess
                                // over the bundled default is billed.
                                const basicQty = Number(item.quantity ?? 1);
                                const editedQty = Number(packageEquipmentQty[key] ?? basicQty);
                                const billedQty = Math.max(0, editedQty - basicQty);
                                const billedPrice = unitPrice * billedQty;
                                const checked = Boolean(selectedPackageEquipments[key]);
                                return (
                                  <div
                                    key={key}
                                    className="flex items-center rounded-2xl bg-secondary-50/60 px-3 py-2 text-sm"
                                  >
                                    <div className="flex w-6/12 items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => {
                                          const nowChecked = !selectedPackageEquipments[key];
                                          editSelectedPackageEquipments((prev) => ({
                                            ...prev,
                                            [key]: nowChecked,
                                          }));
                                          evaluateOverbook(
                                            equipment?.id,
                                            equipment?.name,
                                            nowChecked ? editedQty : 0,
                                            equipment?.is_availabilty_check,
                                            equipment?.quantity,
                                            equipment?.booked_quantity,
                                          );
                                        }}
                                        className="size-4 rounded accent-primary cursor-pointer"
                                      />
                                      <span>{equipment?.name}</span>
                                    </div>
                                    <div className="w-2/12 flex justify-center">
                                      <DblClickUnitPrice
                                        value={unitPrice}
                                        enabled={checked}
                                        onCommit={(price) =>
                                          editPackageEquipmentPrice((prev) => ({ ...prev, [key]: price }))
                                        }
                                      />
                                    </div>
                                    <div className="w-1/12 flex justify-center">
                                      <input
                                        type="number"
                                        min={1}
                                        value={editedQty}
                                        disabled={!checked}
                                        onChange={(e) => {
                                          const raw = e.target.value === "" ? NaN : Number(e.target.value);
                                          // Matches Laravel's keyup handler: reducing the
                                          // quantity down to 0 snaps it back to the
                                          // package's bundled default rather than staying
                                          // at 0. Anything else floors at 1 — the spinner
                                          // must never step below it (Laravel's min="1").
                                          const val =
                                            !Number.isFinite(raw) || raw <= 0
                                              ? Math.max(1, basicQty)
                                              : Math.max(1, raw);
                                          editPackageEquipmentQty((prev) => ({
                                            ...prev,
                                            [key]: val,
                                          }));
                                          // Evaluated on every change (not just above the
                                          // bundled allowance) so stepping back down instantly
                                          // clears a stale warning too — cheap now that this is
                                          // synchronous, no network call to gate.
                                          evaluateOverbook(
                                            equipment?.id,
                                            equipment?.name,
                                            val,
                                            equipment?.is_availabilty_check,
                                            equipment?.quantity,
                                            equipment?.booked_quantity,
                                          );
                                        }}
                                        className="h-8 w-14 rounded-lg border border-gray-200 bg-white px-1 text-center text-sm outline-none focus:border-primary transition-colors disabled:bg-gray-100 disabled:text-gray-400"
                                      />
                                    </div>
                                    <div className="w-1/12 text-center">{billedPrice}</div>
                                    {/* No notes control here, matching Laravel exactly:
                                        NewEnquiryController's equipmentData (Basics) loop
                                        never sets event_package.notes, only rig_notes —
                                        that field is Extras-only in both create and update. */}
                                    <div className="w-2/12 text-center">{billedPrice}</div>
                                  </div>
                                );
                              },
                            )}
                          </div>
                          </div>
                          </div>
                        </div>
                        </Spin>
                      </div>
                    </Card>

                    {/* Extras */}
                    <Card variant="white" className="p-0 overflow-hidden border border-primary/30">
                      <div className="flex items-center justify-between bg-primary px-6 max-sm:px-4 h-[60px] text-white">
                        <h3 className="font-medium">Extras</h3>
                        <button
                          type="button"
                          className="text-white/80 hover:text-white transition-colors"
                          aria-label={cardsOpen.extras ? "Collapse" : "Expand"}
                          onClick={() => setCardsOpen((s) => ({ ...s, extras: !s.extras }))}
                        >
                          {cardsOpen.extras ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </div>
                      <div
                        className="transition-all duration-300 ease-in-out overflow-hidden no-scrollbar"
                        style={{
                          maxHeight: cardsOpen.extras ? 6000 : 0,
                          paddingTop: cardsOpen.extras ? 20 : 0,
                          paddingBottom: cardsOpen.extras ? 20 : 0,
                          opacity: cardsOpen.extras ? 1 : 0,
                        }}
                        aria-hidden={!cardsOpen.extras}
                      >
                        <Spin spinning={isPackageLoading}>
                        <div className="px-6 max-sm:px-4 text-sm text-gray-700">
                          {/* Same fix as the Basics card above — see the comment
                              there for why 680px. */}
                          <div className="overflow-x-auto no-scrollbar">
                          <div className="min-w-[680px]">
                          <div className="mb-2 flex items-center text-xs text-gray-500">
                            <span className="w-6/12">Extras</span>
                            <span className="w-2/12 text-center">Unit Price</span>
                            <span className="w-1/12 text-center">Qty</span>
                            <span className="w-1/12 text-center">Price</span>
                            <span className="w-2/12 text-center">Notes</span>
                          </div>
                          {/* Same `lg:`-only cap as Enquiry Details above — a
                              480/420px scroll window nested inside an already-
                              scrolling page is a mobile-only problem, and the
                              "equal-height cards" goal it serves only applies on a
                              wide screen. */}
                          <div className="space-y-2 lg:max-h-[420px] lg:overflow-y-auto no-scrollbar">
                            {/* Package extras */}
                            {packageData?.data?.extras?.map((extra: ExtraItem) => {
                              const id = extra.id;
                              const key = String(id ?? "");
                              // Both price and quantity are editable (matches
                              // Laravel's dblclick-to-edit fields for Extras
                              // rows) — missing key falls back to the
                              // package's saved defaults.
                              const unitPrice = Number(extrasPrice[key] ?? extra.sell_price ?? 0);
                              const qty = Number(extrasQty[key] ?? 1);
                              const price = unitPrice * qty;
                              const override = extrasOverrides[key];
                              const checked = Boolean(selectedExtras[key]);
                              return (
                                <div
                                  key={id}
                                  className="flex items-center rounded-2xl bg-secondary-50/60 px-3 py-2 text-sm"
                                >
                                  <div className="flex w-6/12 items-center gap-2">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => {
                                        const nowChecked = !selectedExtras[key];
                                        editSelectedExtras((prev) => ({
                                          ...prev,
                                          [key]: nowChecked,
                                        }));
                                        evaluateOverbook(
                                          extra.id,
                                          extra.name,
                                          nowChecked ? qty : 0,
                                          extra.is_availabilty_check,
                                          extra.quantity,
                                          extra.booked_quantity,
                                        );
                                      }}
                                      className="size-4 rounded accent-primary cursor-pointer"
                                    />
                                    <span>{extra.name}</span>
                                  </div>
                                  <div className="w-2/12 flex justify-center">
                                    <DblClickUnitPrice
                                      value={unitPrice}
                                      enabled={checked}
                                      onCommit={(price) =>
                                        editExtrasPrice((prev) => ({ ...prev, [key]: price }))
                                      }
                                    />
                                  </div>
                                  <div className="w-1/12 flex justify-center">
                                    <input
                                      type="number"
                                      min={1}
                                      value={qty}
                                      disabled={!checked}
                                      onChange={(e) => {
                                        const raw = e.target.value === "" ? 1 : Number(e.target.value);
                                        // Floor at 1 — Laravel's Extras qty input is
                                        // min="1", so stepping down stops there.
                                        const val = Number.isFinite(raw) ? Math.max(1, raw) : 1;
                                        editExtrasQty((prev) => ({
                                          ...prev,
                                          [key]: val,
                                        }));
                                        evaluateOverbook(
                                          extra.id,
                                          extra.name,
                                          val,
                                          extra.is_availabilty_check,
                                          extra.quantity,
                                          extra.booked_quantity,
                                        );
                                      }}
                                      className="h-8 w-14 rounded-lg border border-gray-200 bg-white px-1 text-center text-sm outline-none focus:border-primary transition-colors disabled:bg-gray-100 disabled:text-gray-400"
                                    />
                                  </div>
                                  <div className="w-1/12 text-center">{price}</div>
                                  <div className="w-2/12 flex justify-center">
                                    <button
                                      type="button"
                                      title="Add / edit notes"
                                      aria-label={`Notes for ${extra.name}`}
                                      onClick={() =>
                                        openNotesModal(
                                          extra.name ?? "Notes",
                                          override?.notes ?? (extra as ExtraItem & { notes?: string }).notes ?? "",
                                          override?.rig_notes ?? extra.rig_notes ?? "",
                                          (notes, rig_notes) =>
                                            editExtrasOverrides((prev) => ({
                                              ...prev,
                                              [key]: { notes, rig_notes },
                                            })),
                                        )
                                      }
                                    >
                                      <SquareCheckBig
                                        size={19}
                                        className={override ? "text-primary" : "text-gray-400"}
                                      />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}

                            {/* Custom extras */}
                            {customExtras.map((ex) => {
                              const price = ex.sell_price * ex.quantity;
                              return (
                                <div
                                  key={ex.tempId}
                                  className="flex items-center rounded-2xl bg-secondary-50/60 px-3 py-2 text-sm"
                                >
                                  <div className="flex w-6/12 items-center gap-2">
                                    <input
                                      type="checkbox"
                                      checked={ex.selected !== false}
                                      onChange={(e) =>
                                        editCustomExtras((prev) =>
                                          prev.map((c) =>
                                            c.tempId === ex.tempId ? { ...c, selected: e.target.checked } : c,
                                          ),
                                        )
                                      }
                                      className="size-4 rounded accent-primary"
                                    />
                                    <span>{ex.name}</span>
                                  </div>
                                  <div className="w-2/12 flex justify-center">
                                    <DblClickUnitPrice
                                      value={Number(ex.sell_price) || 0}
                                      enabled={ex.selected !== false}
                                      onCommit={(price) =>
                                        editCustomExtras((prev) =>
                                          prev.map((c) =>
                                            c.tempId === ex.tempId ? { ...c, sell_price: price } : c,
                                          ),
                                        )
                                      }
                                    />
                                  </div>
                                  <div className="w-1/12 flex justify-center">
                                    <input
                                      type="number"
                                      min={1}
                                      value={ex.quantity}
                                      disabled={ex.selected === false}
                                      onChange={(e) => {
                                        const raw = e.target.value === "" ? 1 : Number(e.target.value);
                                        const val = Number.isFinite(raw) ? Math.max(1, raw) : 1;
                                        editCustomExtras((prev) =>
                                          prev.map((c) => (c.tempId === ex.tempId ? { ...c, quantity: val } : c)),
                                        );
                                      }}
                                      className="h-8 w-14 rounded-lg border border-gray-200 bg-white px-1 text-center text-sm outline-none focus:border-primary transition-colors disabled:bg-gray-100 disabled:text-gray-400"
                                    />
                                  </div>
                                  <div className="w-1/12 text-center">{price}</div>
                                  {/* Same width as the predefined rows' Notes column. The Remove
                                      button sits inline right after the notes tick — previously
                                      absolutely positioned past the edge of this column, which
                                      pushed it outside the row/card entirely on narrower screens. */}
                                  <div className="w-2/12 flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      title="Edit notes"
                                      onClick={() =>
                                        openNotesModal(
                                          ex.name,
                                          ex.notes,
                                          ex.rig_notes,
                                          (notes, rig_notes) =>
                                            editCustomExtras((prev) =>
                                              prev.map((c) =>
                                                c.tempId === ex.tempId ? { ...c, notes, rig_notes } : c,
                                              ),
                                            ),
                                        )
                                      }
                                    >
                                      <SquareCheckBig
                                        size={19}
                                        className={ex.notes || ex.rig_notes ? "text-primary" : "text-gray-400"}
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      title="Remove"
                                      onClick={() =>
                                        editCustomExtras((prev) =>
                                          prev.filter((c) => c.tempId !== ex.tempId),
                                        )
                                      }
                                      className="text-red-400 hover:text-red-600 transition-colors shrink-0"
                                    >
                                      <X size={14} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          </div>
                          </div>
                        </div>
                        </Spin>
                      </div>
                    </Card>

                    {/* Add New Equipment — primary button below Extras card.
                        Equipment CRUD is Admin/Super Admin only on the backend
                        (matches the legacy Laravel CRM's can:user gate) — Staff
                        never had it, so hide this rather than let it 403. */}
                    {isAdmin && (
                      <div className="flex justify-end">
                        <Button
                          type="primary"
                          onClick={() => setAddEquipModalOpen(true)}
                          className="w-auto flex items-end justify-center gap-2"
                        >
                          <PlusIcon size={15} />
                          Add New Equipment
                        </Button>
                      </div>
                    )}
                  </div>

                {/* Inline sidebar — no separate drawer/overlay. Only once a DJ is
                    picked (item 8: "must remain visible as we build the
                    package"), and only while the 3-dot toggle has it open.

                    Sticky geometry, all in CSS, and the numbers are measured
                    rather than guessed — see below.

                    The scrollport is the `overflow-y-auto` box in LayoutClient,
                    not the window. Two separate paddings sit above this panel:
                    the shell's outer `p-6` (24px) and that scroll box's own
                    `p-8` (32px). The catch is that a sticky offset resolves
                    against the scroll container's CONTENT box, so the 32px is
                    added to whatever `top` says — a plain `top-4` pinned the
                    panel 72px down the viewport (24 + 32 + 16), which is the
                    oversized head gap, and pushed its bottom edge flush against
                    the screen so it read as cut off.

                    Hence the negative offset: -24px cancels most of that 32px
                    and lands the panel a deliberate 32px from the top. Height is
                    then fixed at `100vh-64px` so the bottom lands 32px up from
                    the viewport floor — an even margin top and bottom that holds
                    at any window height, with the panel's own body scrolling
                    inside it.

                    -24px is safe: the scrollport clips at its PADDING box, which
                    is 32px above the content box, so the panel still sits 8px
                    inside the clip boundary. Anything past -32px would start
                    shearing off the panel's header.

                    A fixed `h-` (not `max-h-`) is deliberate — the panel keeps
                    one constant size as you scroll instead of resizing with its
                    contents.

                    Below `xl` the panel is stacked full-width under the form, so
                    neither the pin nor the height applies and it flows naturally.

                    The aside itself must keep the grid's default
                    `align-items: stretch` — it is the sticky element's travel
                    space. Adding `self-start` here would shrink it to the
                    panel's own height and the pin would have nothing to slide
                    against. */}
                {/* `hidden xl:block` — this docked panel is now desktop-only.
                    Below `xl` it used to stack full-width underneath the form,
                    where it was just another long block to scroll past; the
                    off-canvas drawer below replaces it there. */}
                {values.dj?.id && showSummaryDrawer && (
                  <aside className="hidden xl:block xl:w-[29%] xl:shrink-0">
                    <div className="xl:sticky xl:-top-6 xl:h-[calc(100vh-64px)] flex flex-col bg-white rounded-2xl shadow-sm overflow-hidden">
                      {/* Same fixed height as the Enquiry Details header so the
                          two line up exactly, as on the Open Enquiry page. */}
                      <div className="px-6 h-[60px] shrink-0 flex items-center justify-between border-b border-gray-200 bg-gradient-to-r from-white to-slate-50">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide leading-tight">At a Glance</p>
                          <h3 className="themeH1 text-base truncate leading-tight">{values.dj?.name || "Summary"}</h3>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {/* Prints the rig list and its notes only — the narrow
                              sheet the crew actually carries. The page header's
                              Print button covers the full enquiry. */}
                          <button
                            type="button"
                            onClick={() => setPrintMode("rig")}
                            className="p-2 hover:bg-gray-200 rounded-lg transition-colors"
                            aria-label="Print rig list"
                            title="Print rig list and notes"
                          >
                            <Printer size={17} className="text-gray-600" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowSummaryDrawer(false)}
                            className="p-2 -mr-2 hover:bg-gray-200 rounded-lg transition-colors"
                            aria-label="Hide summary"
                          >
                            <X size={18} className="text-gray-600" />
                          </button>
                        </div>
                      </div>
                      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide">
                        {renderSummaryContent()}
                      </div>
                    </div>
                  </aside>
                )}

                {/* ── Summary drawer (below `xl`) ──────────────────────────────
                    Same content as the docked panel above, presented as an
                    off-canvas drawer so it overlays the form instead of being
                    stacked below it. Matches the app's other two drawers
                    (Sidebar, EventPaymentDrawer): dimmed + blurred backdrop,
                    rounded on the inner edge, shadow-2xl, 300ms slide, closes on
                    backdrop tap / X / Escape, body scroll locked while open.

                    `xl:hidden` on the whole thing rather than unmounting it on
                    state, so resizing a desktop window down never leaves an
                    orphaned overlay on screen.

                    Portalled to <body> — the same escape hatch the print sheets
                    below already use — for two reasons. Its natural home is a
                    child of the `flex ... gap-6` row, where even an empty
                    zero-height wrapper still counts as a flex item and the gap
                    would add 24px of dead space under the form on every phone.
                    And `position: fixed` resolves against the nearest ancestor
                    with a transform/filter/containment rather than the viewport,
                    so sitting on <body> keeps the overlay immune to anything the
                    form's wrappers might grow later.

                    NOTE the transition property: `transition-[translate]`, not
                    `transition-[transform]`. Tailwind v4 compiles `translate-x-*`
                    to the standalone `translate` CSS property, so a list naming
                    `transform` matches nothing and the drawer snaps instead of
                    sliding. */}
                {values.dj?.id && typeof document !== "undefined" && createPortal(
                  <div className="xl:hidden" aria-hidden={!mobileSummaryOpen}>
                    <div
                      onClick={() => setMobileSummaryOpen(false)}
                      aria-hidden
                      className={`fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] transition-opacity duration-300 ${
                        mobileSummaryOpen ? "opacity-100" : "pointer-events-none opacity-0"
                      }`}
                    />
                    <aside
                      role="dialog"
                      aria-label="Enquiry summary"
                      className={`fixed right-0 inset-y-0 z-50 w-[min(92vw,420px)] bg-white shadow-2xl rounded-l-3xl overflow-hidden flex flex-col transition-[translate] duration-300 ease-in-out ${
                        mobileSummaryOpen ? "translate-x-0" : "translate-x-full"
                      }`}
                    >
                      <div className="px-5 h-[60px] shrink-0 flex items-center justify-between border-b border-gray-200 bg-gradient-to-r from-white to-slate-50">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide leading-tight">At a Glance</p>
                          <h3 className="themeH1 text-base truncate leading-tight">{values.dj?.name || "Summary"}</h3>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPrintMode("rig")}
                            className="p-2 hover:bg-gray-200 rounded-lg transition-colors"
                            aria-label="Print rig list"
                            title="Print rig list and notes"
                          >
                            <Printer size={17} className="text-gray-600" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setMobileSummaryOpen(false)}
                            className="p-2 -mr-2 hover:bg-gray-200 rounded-lg transition-colors"
                            aria-label="Close summary"
                          >
                            <X size={18} className="text-gray-600" />
                          </button>
                        </div>
                      </div>
                      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide">
                        {renderSummaryContent()}
                      </div>
                    </aside>
                  </div>,
                  document.body,
                )}

                {/* Print sheets. Rendered on <body>, hidden on screen, revealed
                    only for the duration of a print.

                    Theming is done with the brand green as *text and rules*
                    rather than filled bars: browsers drop background colours from
                    print output unless the user ticks "background graphics", so a
                    green header block would come out blank on most printers while
                    green type and rules always render. No flex/grid either — a
                    paginated sheet breaks those across pages badly.

                    `values` here is live Formik state, so an untouched form
                    prints as a blank pro-forma with every label and its rule
                    intact, which is what makes it usable as something to fill in
                    by hand on site. */}
                {printMode &&
                  createPortal(
                    <div id="print-section" className="p-2 text-black">
                      <div className="mb-4 border-b-2 border-[#719984] pb-2">
                        <h1 className="text-lg font-semibold text-[#719984]">
                          {printMode === "rig" ? "Rig List" : "Event Enquiry"}
                        </h1>
                        {values.dj?.name && (
                          <p className="text-xs">{values.dj.name}</p>
                        )}
                      </div>

                      {printMode === "enquiry" ? (
                        <>
                          {/* Every field, blank ones included — an untouched
                              form prints as a fill-in-by-hand pro-forma. */}
                          <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[#719984]">
                            Enquiry Details
                          </h2>
                          <table className="mb-5 w-full text-xs">
                            <tbody>
                              {[
                                ["Name", printClientName],
                                ["Address", values.address],
                                ["Email", values.email],
                                ["Number", values.number],
                                ["Venue", printVenueName],
                                ["DJ / Package", values.dj?.name],
                                ["Event Date", values.eventDate],
                                ["Start Time", values.startTime || "–"],
                                ["End Time", values.endTime || "–"],
                                [
                                  "Deposit Amount",
                                  values.depositAmount
                                    ? `£${Number(values.depositAmount).toLocaleString()}`
                                    : "",
                                ],
                                ["Tell Me More", values.tellMeMore],
                              ].map(([label, v]) => (
                                <tr key={String(label)} className="border-b border-gray-300">
                                  <td className="w-40 py-1.5 pr-4 align-top font-medium">
                                    {label}
                                  </td>
                                  <td className="py-1.5 align-top whitespace-pre-line">
                                    {v || "\u00a0"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </>
                      ) : (
                        /* Rig sheet: just enough to identify the job, then
                           straight into the kit. Blank rows are skipped — this
                           sheet is a reference to work from, not a form. */
                        <table className="mb-5 text-xs">
                          <tbody>
                            {[
                              ["Client", printClientName],
                              ["Venue", printVenueName],
                              ["Event Date", values.eventDate],
                              [
                                "Time",
                                values.startTime && values.endTime
                                  ? `${values.startTime} – ${values.endTime}`
                                  : values.startTime,
                              ],
                            ]
                              .filter(([, v]) => Boolean(v))
                              .map(([label, v]) => (
                                <tr key={String(label)}>
                                  <td className="pr-4 align-top font-medium">{label}</td>
                                  <td className="align-top">{v}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      )}

                      {/* Equipment belongs on BOTH sheets — it is the substance
                          of the rig list, and making it enquiry-only is what left
                          the rig sheet with nothing but a "No rig notes" line. */}
                      <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[#719984]">
                        {printMode === "enquiry" ? "Package" : "Equipment"}
                      </h2>
                      {equipmentList.length ? (
                        <ul className="mb-5 text-xs">
                          {equipmentList.map((r, i) => (
                            <li key={i} className="border-b border-gray-300 py-1.5">
                              <span className="font-medium">{r.qty > 1 ? `${r.qty}x ` : ""}{r.name}</span>
                              {r.notes && (
                                <>
                                  {" — "}
                                  <span
                                    className="whitespace-pre-line italic"
                                    dangerouslySetInnerHTML={{ __html: r.notes }}
                                  />
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mb-5 text-xs italic">No items selected</p>
                      )}

                      <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[#719984]">
                        Rig Notes
                      </h2>
                      {rigNotesList.length ? (
                        <ul className="text-xs">
                          {rigNotesList.map((r, i) => (
                            <li key={i} className="border-b border-gray-300 py-1.5">
                              <p className="font-medium">{r.qty > 1 ? `${r.qty}x ` : ""}{r.name}</p>
                              <p
                                className="whitespace-pre-line"
                                dangerouslySetInnerHTML={{ __html: r.rig_notes ?? "" }}
                              />
                              {r.notes && (
                                <p
                                  className="whitespace-pre-line italic"
                                  dangerouslySetInnerHTML={{ __html: `Notes: ${r.notes}` }}
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs italic">No rig notes</p>
                      )}

                      {printMode === "enquiry" && (
                        <p className="mt-5 border-t-2 border-[#719984] pt-2 text-sm font-semibold">
                          Total:{" "}
                          <span className="text-[#719984]">
                            {"£" + (Number(totalPrice) || 0).toLocaleString()}
                          </span>
                        </p>
                      )}
                    </div>,
                    document.body,
                  )}
              </div>
              </div>
            </Form>
          );
        }}
      </Formik>

      <ConfigProvider theme={{ components: { Modal: { paddingMD: 0, paddingContentHorizontalLG: 0 } }, token: { borderRadiusLG: 16 } }}>

      {/* Notes Modal — editable */}
      <Modal
        open={notesModalOpen}
        onCancel={() => setNotesModalOpen(false)}
        footer={null}
        closable={false}
        rootClassName="green-header-modal"
        title={
          <div className="flex justify-between items-center">
            <span className="text-white font-semibold">Add Notes</span>
            <button onClick={() => setNotesModalOpen(false)} className="text-white opacity-80 hover:opacity-100">
              <X size={16} />
            </button>
          </div>
        }
        styles={{
          header: { background: "#719984", padding: "16px 24px", borderRadius: "16px 16px 0 0" },
          body: { padding: "20px 24px" },
        }}
        centered
      >
        <div className="space-y-4">
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">Notes</label>
            <textarea
              className="w-full rounded-lg border border-gray-200 bg-secondary-100 px-3 py-2 text-sm outline-none resize-none focus:border-primary transition-colors"
              rows={4}
              value={notesEditValues.notes}
              onChange={(e) => setNotesEditValues((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Enter notes..."
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">Rig Notes</label>
            <textarea
              className="w-full rounded-lg border border-gray-200 bg-secondary-100 px-3 py-2 text-sm outline-none resize-none focus:border-primary transition-colors"
              rows={4}
              value={notesEditValues.rig_notes}
              onChange={(e) => setNotesEditValues((prev) => ({ ...prev, rig_notes: e.target.value }))}
              placeholder="Enter rig notes..."
            />
          </div>
          <div className="flex justify-center pt-1">
            <Button
              type="primary"
              className="min-w-[120px]!"
              onClick={() => {
                notesOnSaveRef.current?.(notesEditValues.notes, notesEditValues.rig_notes);
                setNotesModalOpen(false);
                // Existing event: save it now, like Update (see effect above).
                if (editId) setNotesSaveRequest((n) => n + 1);
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </Modal>

      {/* Add Equipment Modal */}
      <Modal
        open={addEquipModalOpen}
        onCancel={() => { setAddEquipModalOpen(false); resetAddEquipForm(); }}
        footer={null}
        closable={false}
        rootClassName="green-header-modal"
        title={
          <div className="flex justify-between items-center">
            <span className="text-white font-semibold">Add Equipment</span>
            <button onClick={() => { setAddEquipModalOpen(false); resetAddEquipForm(); }} className="text-white opacity-80 hover:opacity-100">
              <X size={16} />
            </button>
          </div>
        }
        styles={{
          header: { background: "#719984", padding: "16px 24px", borderRadius: "16px 16px 0 0" },
          body: { padding: "20px 24px" },
        }}
        centered
      >
        <div className="space-y-4">
          {/* "Do you have the equipment?" comes first, per the Figma design —
              it decides whether the form below asks for a Quantity (we own it)
              or a Supplier (hired in, and this equipment gets linked to them). */}
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">
              Do you have the equipment? <span className="text-red-500">*</span>
            </label>
            <AntSelect
              className="w-full"
              value={addEquipForm.has_equipment}
              onChange={(val: "yes" | "no") =>
                setAddEquipForm((prev) => ({
                  ...prev,
                  has_equipment: val,
                  quantity: "",
                  supplier_id: "",
                  supplier_name: "",
                }))
              }
              options={[
                { label: "Yes", value: "yes" },
                { label: "No", value: "no" },
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">
              Equipment Name <span className="text-red-500">*</span>
            </label>
            <input
              className="h-10 w-full rounded-xl border border-gray-200 bg-secondary-100 px-3 text-sm outline-none focus:border-primary transition-colors"
              placeholder="Equipment name"
              value={addEquipForm.name}
              onChange={(e) => setAddEquipForm((prev) => ({ ...prev, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">
              Cost Price <span className="text-red-500">*</span>
            </label>
            <input
              type="number"
              className="h-10 w-full rounded-xl border border-gray-200 bg-secondary-100 px-3 text-sm outline-none focus:border-primary transition-colors"
              placeholder="0"
              value={addEquipForm.cost_price}
              onChange={(e) => setAddEquipForm((prev) => ({ ...prev, cost_price: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">
              Sell Price <span className="text-red-500">*</span>
            </label>
            <input
              type="number"
              className="h-10 w-full rounded-xl border border-gray-200 bg-secondary-100 px-3 text-sm outline-none focus:border-primary transition-colors"
              placeholder="0"
              value={addEquipForm.sell_price}
              onChange={(e) => setAddEquipForm((prev) => ({ ...prev, sell_price: e.target.value }))}
            />
          </div>

          {addEquipForm.has_equipment === "yes" ? (
            <div>
              <label className="text-xs font-medium text-gray-700 mb-1 block">
                Quantity <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                min={1}
                className="h-10 w-full rounded-xl border border-gray-200 bg-secondary-100 px-3 text-sm outline-none focus:border-primary transition-colors"
                placeholder="Enter Quantity"
                value={addEquipForm.quantity}
                onChange={(e) => setAddEquipForm((prev) => ({ ...prev, quantity: e.target.value }))}
              />
            </div>
          ) : (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-gray-700">
                  Supplier Company Name <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  className="text-xs font-medium text-primary"
                  onClick={() => {
                    setShowNewSupplier((v) => !v);
                    setAddEquipForm((prev) => ({ ...prev, supplier_id: "", supplier_name: "" }));
                  }}
                >
                  {showNewSupplier ? "Select Existing" : "+ Add New Supplier"}
                </button>
              </div>
              {showNewSupplier ? (
                <input
                  className="h-10 w-full rounded-xl border border-gray-200 bg-secondary-100 px-3 text-sm outline-none focus:border-primary transition-colors"
                  placeholder="New Supplier Name"
                  value={addEquipForm.supplier_name}
                  onChange={(e) => setAddEquipForm((prev) => ({ ...prev, supplier_name: e.target.value }))}
                />
              ) : (
                <AntSelect
                  className="w-full"
                  placeholder="Select Suppliers"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  options={(supplierDropdownData ?? []).map((s: { id: number | string; name?: string; company_name?: string }) => ({
                    label: s.company_name ?? s.name ?? "",
                    value: String(s.id),
                  }))}
                  value={addEquipForm.supplier_id ? String(addEquipForm.supplier_id) : undefined}
                  onChange={(val) => setAddEquipForm((prev) => ({ ...prev, supplier_id: val ?? "" }))}
                />
              )}
            </div>
          )}

          <div className="flex justify-center gap-3 pt-2">
            <Button
              className="min-w-[90px]!"
              onClick={() => { setAddEquipModalOpen(false); resetAddEquipForm(); }}
            >
              Close
            </Button>
            <Button type="primary" className="min-w-[90px]!" onClick={handleAddEquipmentSave} loading={addEquipmentMutation.isPending} disabled={addEquipmentMutation.isPending}>
              Save
            </Button>
          </div>
        </div>
      </Modal>

      </ConfigProvider>

      {/* Send Quote modal */}
      {sendQuoteOpen && (
        <SendBrochureModal
          open={sendQuoteOpen}
          sendMode="quote"
          eventId={sendQuoteData.eventId}
          template={
            sendQuoteData.template as {
              id?: string;
              email_name?: string;
              subject?: string;
              body?: string;
            } | null
          }
          companies={sendQuoteData.companies as Array<{ id: string | number; name: string }> | null}
          onCancel={() => {
            setSendQuoteOpen(false);
            setSendQuoteData({ template: null, companies: null, eventId: "" });
          }}
        />
      )}
    </>
  );
};

export default NewEnquiryPage;
