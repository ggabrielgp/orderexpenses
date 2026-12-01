/**
 * Brings a settings form into view after a row's `Editar` loaded it.
 *
 * The form sits above the list, so editing a row further down would otherwise change content the
 * user cannot see. The panel scrolls smoothly to the form (instantly under reduced motion), focus
 * moves to the form heading — not a field, so a phone does not raise its keyboard before the user
 * chooses what to change — and the card plays a short highlight so the eye lands on it.
 */
export function revealEditForm(form: HTMLElement | null, heading: HTMLElement | null): void {
	if (!form) return;
	const view = form.ownerDocument?.defaultView;
	const reduceMotion = view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
	form.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
	heading?.focus({ preventScroll: true });
	form.classList.remove("is-revealed");
	// Reading layout restarts the highlight when the same form is revealed twice in a row.
	void form.offsetWidth;
	form.classList.add("is-revealed");
}
