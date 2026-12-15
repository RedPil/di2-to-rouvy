import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CloseBehaviorModal } from "./CloseBehaviorModal";

describe("CloseBehaviorModal", () => {
  it("does not render when closed", () => {
    render(
      <CloseBehaviorModal
        open={false}
        onMinimizeToTray={vi.fn()}
        onQuit={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("checks 'Remember my choice' by default and passes remember state to Minimize to Tray and Quit App", () => {
    const onMinimizeToTray = vi.fn();
    const onQuit = vi.fn();
    const onCancel = vi.fn();

    render(
      <CloseBehaviorModal
        open={true}
        onMinimizeToTray={onMinimizeToTray}
        onQuit={onQuit}
        onCancel={onCancel}
      />
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /remember my choice/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /minimize to tray/i }));
    expect(onMinimizeToTray).toHaveBeenCalledWith(true);

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /minimize to tray/i }));
    expect(onMinimizeToTray).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: /quit app/i }));
    expect(onQuit).toHaveBeenCalledWith(false);

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /quit app/i }));
    expect(onQuit).toHaveBeenLastCalledWith(true);
  });

  it("invokes onCancel on Cancel button click and Escape key", () => {
    const onCancel = vi.fn();

    render(
      <CloseBehaviorModal
        open={true}
        onMinimizeToTray={vi.fn()}
        onQuit={vi.fn()}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("resets 'Remember my choice' to checked when reopened", () => {
    const { rerender } = render(
      <CloseBehaviorModal
        open={true}
        onMinimizeToTray={vi.fn()}
        onQuit={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /remember my choice/i,
    }) as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    rerender(
      <CloseBehaviorModal
        open={false}
        onMinimizeToTray={vi.fn()}
        onQuit={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    rerender(
      <CloseBehaviorModal
        open={true}
        onMinimizeToTray={vi.fn()}
        onQuit={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const reopenedCheckbox = screen.getByRole("checkbox", {
      name: /remember my choice/i,
    }) as HTMLInputElement;
    expect(reopenedCheckbox.checked).toBe(true);
  });

  it("hides 'Remember my choice' and passes false when canRemember is false", () => {
    const onMinimizeToTray = vi.fn();
    const onQuit = vi.fn();

    render(
      <CloseBehaviorModal
        open={true}
        canRemember={false}
        onMinimizeToTray={onMinimizeToTray}
        onQuit={onQuit}
        onCancel={vi.fn()}
      />
    );

    expect(
      screen.queryByRole("checkbox", { name: /remember my choice/i })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /minimize to tray/i }));
    expect(onMinimizeToTray).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: /quit app/i }));
    expect(onQuit).toHaveBeenCalledWith(false);
  });
});
