import "@testing-library/jest-dom/vitest";

/**
 * jsdom has no modal dialogs or popovers yet; this gives the tests just enough of them. A
 * button with `popovertarget` toggles its popover; a shown popover is made visible inline.
 */
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};

function setPopover(el: HTMLElement, open: boolean) {
  el.style.display = open ? "block" : "";
  el.dispatchEvent(
    Object.assign(new Event("toggle"), { newState: open ? "open" : "closed" }),
  );
}
HTMLElement.prototype.showPopover = function (this: HTMLElement) {
  setPopover(this, true);
};
HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
  setPopover(this, false);
};

document.addEventListener("click", (e) => {
  const button = (e.target as Element).closest("button[popovertarget]");
  if (!(button instanceof HTMLButtonElement) || button.disabled) return;
  const menu = document.getElementById(button.getAttribute("popovertarget")!);
  if (menu) setPopover(menu, menu.style.display !== "block");
});

export {};
