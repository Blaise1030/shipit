import { fireEvent, screen } from "@testing-library/react";

/** Open a tab the way a mouse does. ui-sdk tabs need the whole pointer sequence; a lone click or mousedown doesn't switch. */
export function selectTab(name: string): void {
  const tab = screen.getByRole("tab", { name });
  fireEvent.pointerDown(tab, { button: 0, pointerType: "mouse", pointerId: 1 });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.pointerUp(tab, { button: 0, pointerType: "mouse", pointerId: 1 });
  fireEvent.mouseUp(tab);
  fireEvent.click(tab, { detail: 1 });
}
