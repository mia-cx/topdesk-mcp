/** After this, a form can be sent again. Its answer may have opened an app instead of a page. */
const retryAfterMs = 15_000;

const submitButtons = (form: HTMLFormElement) =>
  [...form.elements].filter(
    (element): element is HTMLButtonElement =>
      element instanceof HTMLButtonElement && element.type === "submit",
  );

/** What to show the spinner on. A hidden form is sent from a menu, which has closed by now, so there it's the button beside it. */
const visibleButton = (form: HTMLFormElement, submitter: HTMLElement | null) =>
  form.hidden
    ? form.parentElement?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
    : submitter;

function reset(buttons: Iterable<HTMLButtonElement>) {
  for (const button of buttons) {
    button.disabled = false;
    delete button.dataset.sent;
    button.removeAttribute("aria-busy");
  }
}

/** Shows that a form is on its way, and keeps it from being sent twice, until the next page is there. */
export function showPending(event: SubmitEvent) {
  const { submitter, target } = event;
  if (event.defaultPrevented || !(target instanceof HTMLFormElement)) return;
  const shown = visibleButton(target, submitter);
  const buttons = submitButtons(target).filter(({ disabled }) => !disabled);
  if (shown instanceof HTMLButtonElement && !buttons.includes(shown))
    buttons.push(shown);
  // The browser reads the form after this event, and leaves out a disabled button's value.
  setTimeout(() => {
    for (const button of buttons) {
      button.disabled = true;
      button.dataset.sent = "";
    }
    shown?.setAttribute("aria-busy", "true");
  });
  setTimeout(() => reset(buttons), retryAfterMs);
}

/** The browser's back button can bring a page back as it was left. */
export function clearPending({ persisted }: PageTransitionEvent) {
  if (persisted) reset(document.querySelectorAll("button[data-sent]"));
}
