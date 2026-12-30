"use client";

import { createContext, isValidElement, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Dialogs: Radix for what a dialog must do (focus kept inside, Escape and a
 * click outside close it, the page behind left alone, screen readers told),
 * Motion for how it moves. On a desktop it springs up into the middle of the
 * screen and settles; on a phone it is a sheet that rises from the bottom
 * and is dragged down by its handle to close. Closing plays it backwards.
 * Someone who asked their system for less motion gets a plain fade.
 */

const DialogState = createContext({ open: false, setOpen: () => {} });

/** Open or closed, as the caller says (`open`) or on its own (a DialogTrigger). */
function Dialog({ open: openProp, defaultOpen = false, onOpenChange, children, ...props }) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  const setOpen = useCallback(
    (next) => {
      if (openProp === undefined) setOwn(next);
      onOpenChange?.(next);
    },
    [openProp, onOpenChange]
  );
  return (
    <DialogState.Provider value={{ open, setOpen }}>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen} {...props}>
        {children}
      </DialogPrimitive.Root>
    </DialogState.Provider>
  );
}
const LAZY = Symbol.for("react.lazy");

/**
 * The button that opens a dialog. A page often builds that button on the server (trigger={<Button>Edit</Button>});
 * on a busy page it reaches the browser as a reference to it (a lazy element, sometimes one inside another), which
 * Radix can't attach to ("Primitive.button failed to slot onto its children"): that took the whole page down
 * (Nov 2026: the lead sheet, the Projects list). It is unwrapped here as React itself would (waiting, if it must,
 * like any lazy element), so the button is the same one the server drew; anything still not an element is wrapped
 * in a span that takes no space of its own, for the dialog to open from.
 */
function DialogTrigger({ asChild, children, ...props }) {
  let child = children;
  for (let i = 0; asChild && i < 5 && child?.$$typeof === LAZY && typeof child._init === "function"; i += 1) {
    child = child._init(child._payload);
  }
  if (asChild && !isValidElement(child)) {
    return (
      <DialogPrimitive.Trigger asChild {...props}>
        <span className="contents">{child}</span>
      </DialogPrimitive.Trigger>
    );
  }
  return <DialogPrimitive.Trigger asChild={asChild} {...props}>{child}</DialogPrimitive.Trigger>;
}
function DialogClose(props) {
  return <DialogPrimitive.Close {...props} />;
}

// A phone: under Tailwind's `sm`, where dialogs become bottom sheets.
const PHONE = "(max-width: 639px)";
const subscribe = (onChange) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);

const SPRING = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 };
const MOTION = {
  desktop: {
    // No blur filter in the move: Motion leaves "blur(0px)" on the box once it settles, and the browser then
    // redraws the whole box through a filter on every key typed (Sean, Dec 2026: typing lags in windows only).
    initial: { opacity: 0, scale: 0.94, y: 12 },
    animate: { opacity: 1, scale: 1, y: 0, transition: SPRING },
    exit: { opacity: 0, scale: 0.97, y: 6, transition: { duration: 0.12, ease: "easeIn" } },
  },
  phone: {
    initial: { y: "100%" },
    animate: { y: 0, transition: { type: "spring", stiffness: 380, damping: 38 } },
    exit: { y: "100%", transition: { duration: 0.18, ease: "easeIn" } },
  },
  reduced: {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: 0.15 } },
    exit: { opacity: 0, transition: { duration: 0.1 } },
  },
};

/**
 * The dialog itself. Never taller than the screen: a form longer than the
 * room scrolls inside the box, and its DialogFooter (Save, Cancel) stays
 * pinned at the bottom. `veil`: how much the page behind is dimmed, 0 (clear)
 * to 1 (the usual; Appearance's 0, the page shown clear beside it), and `veilBlur` how far it also blurs at 1
 * (px). None blurs now: a blur over the whole screen is redrawn on every key typed in the window, which lagged
 * on slower PCs (Sean, Dec 2026), so they're dimmed a little more instead. `side`: on a desktop, at the right
 * edge rather than the middle (Appearance, so the page shows beside it).
 */
// Whether an event outside a dialog came from the phone's window, which floats over it.
const onPhone = (e) => Boolean(e?.target?.closest?.("[data-phone-window]") || e?.detail?.originalEvent?.target?.closest?.("[data-phone-window]"));

/**
 * A dropdown's open list scrolls with the mouse wheel inside a dialog (Nov 2026: "Calls through the day",
 * its list of people). Chrome draws a styled <select>'s list outside the page, so the dialog's scroll
 * lock (Radix) found nothing there that scrolls and cancelled the wheel; the scrollbar still dragged.
 * A wheel over an open list goes no further than the dialog, and the browser scrolls the list itself.
 */
const openList = (select) => {
  try {
    return select.matches(":open");
  } catch {
    return false; // no :open, no styled list: the system's own, which the lock never touches
  }
};
const onListWheel = (e) => {
  const select = e.target?.closest?.("select");
  if (select && openList(select)) e.stopPropagation();
};
// A ref, so the listener is the browser's own and runs before the lock's (on the document).
const passWheelToLists = (node) => {
  if (!node) return undefined;
  node.addEventListener("wheel", onListWheel, { passive: true });
  return () => node.removeEventListener("wheel", onListWheel);
};

// Typing, not a slider or a switch moved (the Appearance window's still closes on a click outside).
const typedInto = (el) => el?.tagName === "TEXTAREA" || el?.isContentEditable
  || (el?.tagName === "INPUT" && !["range", "checkbox", "radio", "color", "button", "submit", "reset", "file"].includes(el.type));

// closeClassName places the × (e.g. in line with a header's buttons, as the chat window's is).
function DialogContent({ className, closeClassName, children, veil = 1, veilBlur = 0, side = false, ...props }) {
  const { open, setOpen } = useContext(DialogState);
  const reduced = useReducedMotion();
  const phone = usePhone();
  const drag = useDragControls();
  const moves = reduced ? MOTION.reduced : phone ? MOTION.phone : MOTION.desktop;

  // A form being filled in stays open when the pointer slips outside it (Sean, Nov 2026: a New project
  // sheet half filled in went with a stray click, to start over). It closes with its own buttons, the ×
  // or Escape. One that only shows something (a chart, a file) still closes on a click outside.
  const box = useRef(null);
  const typed = useRef(false);
  useEffect(() => {
    if (open) typed.current = false;
  }, [open]);
  const contentRef = useCallback((node) => {
    box.current = node;
    return passWheelToLists(node);
  }, []);
  const holding = () => typed.current || Boolean(box.current?.querySelector('form:not([method="get" i])'));
  // A click outside one that stays open says so (Dec 2026: "When i click outside of window, there is no response… add
  // an effect such as a vibration"): a short shake (with reduced motion, a ring that flashes), and a buzz on a phone
  // that can. `translate`, not `transform`, so it doesn't fight the opening animation's.
  const nudge = () => {
    const el = box.current;
    if (!el?.animate) return;
    if (reduced) {
      el.animate([{ outline: "0 solid var(--primary)" }, { outline: "3px solid var(--primary)" }, { outline: "0 solid var(--primary)" }], { duration: 500, easing: "ease-out" });
    } else {
      el.animate(
        [{ translate: "0 0" }, { translate: "-10px 0" }, { translate: "9px 0" }, { translate: "-7px 0" }, { translate: "5px 0" }, { translate: "-2px 0" }, { translate: "0 0" }],
        { duration: 420, easing: "ease-in-out" },
      );
    }
    if (phone) navigator.vibrate?.(60);
  };
  const outside = (e, own, pointer = false) => {
    if (onPhone(e)) return e.preventDefault();
    if (holding()) {
      e.preventDefault();
      if (pointer) nudge();
      return undefined;
    }
    return own?.(e);
  };

  return (
    <AnimatePresence>
      {open ? (
        <DialogPrimitive.Portal key="dialog" forceMount>
          <DialogPrimitive.Overlay forceMount asChild>
            <motion.div
              className="fixed inset-0 z-50"
              data-dialog-veil={veil}
              style={{ backgroundColor: `rgb(0 0 0 / ${(veilBlur ? 0.55 : 0.62) * veil})`, backdropFilter: veil > 0 && veilBlur ? `blur(${veilBlur * veil}px)` : "none", WebkitBackdropFilter: veil > 0 && veilBlur ? `blur(${veilBlur * veil}px)` : "none" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.2 } }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
            />
          </DialogPrimitive.Overlay>
          {/* Centres the box on a desktop and seats it on the bottom edge on a
              phone; clicks pass through it to the overlay. */}
          <div className={cn("pointer-events-none fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4", side && "sm:justify-end sm:pr-6")}>
            <DialogPrimitive.Content forceMount asChild {...props}
              // The phone floats over a dialog (a call from an appointment's window): pressing it leaves the dialog open.
              onPointerDownOutside={(e) => outside(e, props.onPointerDownOutside, true)}
              onInteractOutside={(e) => outside(e, props.onInteractOutside)}
              onFocusOutside={(e) => (onPhone(e) ? e.preventDefault() : props.onFocusOutside?.(e))}>
              <motion.div
                ref={contentRef}
                onInputCapture={(e) => { if (typedInto(e.target)) typed.current = true; }}
                data-dialog-content
                {...moves}
                // A phone's sheet follows the handle down, and goes when let go far or fast enough.
                drag={phone && !reduced ? "y" : false}
                dragControls={drag}
                dragListener={false}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 0.7 }}
                onDragEnd={(_, info) => {
                  if (info.offset.y > 110 || info.velocity.y > 650) setOpen(false);
                }}
                className={cn(
                  // No padding at the bottom: the footer brings its own, so it can sit on the
                  // very edge while the fields scroll (globals.css pads a box without one).
                  "pointer-events-auto relative flex max-h-[92svh] w-full max-w-lg flex-col gap-4 overflow-y-auto overscroll-contain border bg-card px-5 pt-5 text-card-foreground outline-none",
                  "rounded-t-2xl shadow-[0_-12px_40px_-12px_rgb(0_0_0/0.45)]",
                  "sm:max-h-[90svh] sm:w-[calc(100vw-2rem)] sm:rounded-xl sm:shadow-[0_24px_70px_-20px_rgb(0_0_0/0.55),0_0_0_1px_color-mix(in_srgb,var(--primary)_12%,transparent)]",
                  className
                )}
              >
                {phone ? (
                  <div
                    data-dialog-handle
                    aria-hidden
                    onPointerDown={(event) => drag.start(event)}
                    className="-mx-5 -mt-3 -mb-2 flex shrink-0 cursor-grab touch-none justify-center py-2 active:cursor-grabbing"
                  >
                    <span className="h-1.5 w-10 rounded-full bg-muted-foreground/35" />
                  </div>
                ) : null}
                {children}
                <DialogPrimitive.Close data-dialog-close className={cn("absolute right-4 top-4 rounded-md p-0.5 text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40", closeClassName)}>
                  <X className="size-4" />
                  <span className="sr-only">Close</span>
                </DialogPrimitive.Close>
              </motion.div>
            </DialogPrimitive.Content>
          </div>
        </DialogPrimitive.Portal>
      ) : null}
    </AnimatePresence>
  );
}

function DialogHeader({ className, ...props }) {
  return <div className={cn("flex flex-col gap-1 pr-8", className)} {...props} />;
}

function DialogFooter({ className, ...props }) {
  return (
    <div
      data-dialog-footer
      className={cn("sticky bottom-0 z-10 -mx-5 flex shrink-0 flex-wrap items-center justify-end gap-2 bg-card px-5 pb-5 pt-1", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }) {
  return (
    <DialogPrimitive.Title
      data-dialog-title
      className={cn("text-base font-semibold tracking-tight", className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }) {
  return (
    <DialogPrimitive.Description
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
