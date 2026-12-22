// Shows that a form is on its way, and keeps it from being sent twice, until the next page is there.
// A file of its own, so that it works before the app's own script has loaded, or if that can't load.
(() => {
  /** After this, a form can be sent again. Its answer may have opened an app instead of a page. */
  const retryAfterMs = 15_000;

  const isButton = (element) => element instanceof HTMLButtonElement;

  /** What to show the spinner on. A hidden form is sent from a menu, which has closed by now, so there it's the button beside it. */
  const visibleButton = (form, submitter) =>
    form.hidden
      ? form.parentElement?.querySelector('[aria-haspopup="menu"]')
      : submitter;

  function reset(buttons) {
    for (const button of buttons) {
      button.disabled = false;
      delete button.dataset.sent;
      button.removeAttribute("aria-busy");
    }
  }

  addEventListener("submit", (event) => {
    const { submitter, target: form } = event;
    if (event.defaultPrevented) return;
    const shown = visibleButton(form, submitter);
    const buttons = [...form.elements].filter(
      (element) =>
        isButton(element) && element.type === "submit" && !element.disabled,
    );
    if (isButton(shown) && !buttons.includes(shown)) buttons.push(shown);
    // The browser reads the form after this event, and leaves out a disabled button's value.
    setTimeout(() => {
      for (const button of buttons) {
        button.disabled = true;
        button.dataset.sent = "";
      }
      shown?.setAttribute("aria-busy", "true");
    });
    setTimeout(() => reset(buttons), retryAfterMs);
  });

  // The browser's back button can bring a page back as it was left.
  addEventListener("pageshow", ({ persisted }) => {
    if (persisted) reset(document.querySelectorAll("button[data-sent]"));
  });
})();
