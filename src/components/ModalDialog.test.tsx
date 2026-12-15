import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ModalDialog } from "./ModalDialog";

describe("ModalDialog", () => {
  it("does not render or react to Escape when closed", () => {
    const onClose = vi.fn();
    render(
      <ModalDialog open={false} titleId="test-title" onClose={onClose}>
        <h3 id="test-title">Dialog</h3>
      </ModalDialog>
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape, ignores other keys, and stops Escape from reaching background listeners", () => {
    const onClose = vi.fn();
    const backgroundEscape = vi.fn();
    const onBackgroundKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") backgroundEscape();
    };
    window.addEventListener("keydown", onBackgroundKey);

    try {
      render(
        <ModalDialog open={true} titleId="test-title" onClose={onClose}>
          <h3 id="test-title">Dialog</h3>
        </ModalDialog>
      );

      const dialog = screen.getByRole("dialog", { name: "Dialog" });
      expect(dialog).toHaveAttribute("aria-modal", "true");

      fireEvent.keyDown(window, { key: "Enter" });
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(backgroundEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onBackgroundKey);
    }
  });

  it("moves focus to the dialog on open and restores focus on close", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">Trigger</button>
        <ModalDialog open={false} titleId="focus-title" onClose={onClose}>
          <h3 id="focus-title">Focus Dialog</h3>
        </ModalDialog>
      </>
    );

    const trigger = screen.getByRole("button", { name: "Trigger" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    rerender(
      <>
        <button type="button">Trigger</button>
        <ModalDialog open={true} titleId="focus-title" onClose={onClose}>
          <h3 id="focus-title">Focus Dialog</h3>
        </ModalDialog>
      </>
    );

    const dialog = screen.getByRole("dialog", { name: "Focus Dialog" });
    expect(document.activeElement).toBe(dialog);

    rerender(
      <>
        <button type="button">Trigger</button>
        <ModalDialog open={false} titleId="focus-title" onClose={onClose}>
          <h3 id="focus-title">Focus Dialog</h3>
        </ModalDialog>
      </>
    );

    expect(document.activeElement).toBe(trigger);
  });
});
