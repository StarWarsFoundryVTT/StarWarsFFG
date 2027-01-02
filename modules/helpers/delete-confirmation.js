const { DialogV2 } = foundry.applications.api;

const DELETE_CONTROLS = '.item-delete, .crew-delete, .remove-item, .flat_editor[data-action="delete"]';

export function confirmDeletes(element) {
  if (!element) return;
  element.addEventListener("click", async (event) => {
    const control = event.target.closest(DELETE_CONTROLS);
    if (!control || !element.contains(control) || event.shiftKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const confirmed = await DialogV2.confirm({
      window: {title: "SWFFG.DeleteConfirm.Title"},
      content: `<p>${_loc("SWFFG.DeleteConfirm.Body")}</p>`,
    });
    if (!confirmed) return;
    const replay = new MouseEvent("click", {bubbles: true, cancelable: true, shiftKey: true});
    event.target.dispatchEvent(replay);
  }, {capture: true});
}
