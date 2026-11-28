import type { FieldMeta } from "@kit/core";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FieldEditor, FieldValue } from "../src/fields";

const meta = (format: FieldMeta["format"], extra: Partial<FieldMeta> = {}): FieldMeta => ({
  path: "f",
  label: "Field",
  format,
  nullable: true,
  ...extra,
});

describe("FieldValue (display widgets)", () => {
  it.each([
    ["text", "INV-1", "INV-1"],
    ["number", 1234.5, "1,234.5"],
    ["money", { amountMinor: 128450, currency: "NGN" }, "1,284.50 NGN"],
    ["quantity", { qty: 12, unit: "carton" }, "12 carton"],
    ["date", "2026-10-14", "14 Oct 2026"],
    ["enum", "credit_note", "Credit note"],
    ["boolean", true, "Yes"],
    ["longtext", "A longer note about this line", "A longer note about this line"],
  ] as const)("%s", (format, value, text) => {
    render(<FieldValue value={value} meta={meta(format)} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("shows a dash for empty values and emphasises non-zero amounts", () => {
    const { container } = render(
      <>
        <FieldValue value={null} meta={meta("text")} />
        <FieldValue
          value={{ amountMinor: -500, currency: "USD" }}
          meta={meta("money")}
          emphasis="nonzero"
          compact
        />
      </>,
    );
    expect(screen.getByText("—")).toBeTruthy();
    const strong = screen.getByText("-5.00");
    expect(strong.className).toContain("font-semibold");
    expect(container.textContent).not.toContain("USD");
  });
});

describe("FieldEditor (edit widgets)", () => {
  it("money: types a decimal, saves integer minor units in the same currency", async () => {
    const onSave = vi.fn();
    render(
      <FieldEditor
        meta={meta("money")}
        value={{ amountMinor: 100, currency: "NGN" }}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    const input = screen.getByLabelText("Field");
    await userEvent.clear(input);
    await userEvent.type(input, "1,284.50{Enter}");
    expect(onSave).toHaveBeenCalledWith({ amountMinor: 128450, currency: "NGN" });
  });

  it("money: rejects text that is not an amount", async () => {
    const onSave = vi.fn();
    render(<FieldEditor meta={meta("money")} value={null} onSave={onSave} onCancel={() => {}} />);
    await userEvent.type(screen.getByLabelText("Field"), "lots{Enter}");
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/amount/);
  });

  it("number, text and date", async () => {
    const onSave = vi.fn();
    const { unmount } = render(
      <FieldEditor meta={meta("number")} value={3} onSave={onSave} onCancel={() => {}} />,
    );
    await userEvent.clear(screen.getByLabelText("Field"));
    await userEvent.type(screen.getByLabelText("Field"), "12.5{Enter}");
    expect(onSave).toHaveBeenLastCalledWith(12.5);
    unmount();
    render(
      <FieldEditor meta={meta("date")} value="2026-10-01" onSave={onSave} onCancel={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText("Field"), { target: { value: "2026-11-02" } });
    fireEvent.keyDown(screen.getByLabelText("Field"), { key: "Enter" });
    expect(onSave).toHaveBeenLastCalledWith("2026-11-02");
  });

  it("enum offers the schema's options", async () => {
    const onSave = vi.fn();
    render(
      <FieldEditor
        meta={meta("enum", { enumValues: ["invoice", "credit_note"], nullable: false })}
        value="invoice"
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Field"), "credit_note");
    await userEvent.click(screen.getByText("Save"));
    expect(onSave).toHaveBeenCalledWith("credit_note");
  });

  it("quantity needs a number and a unit", async () => {
    const onSave = vi.fn();
    render(
      <FieldEditor
        meta={meta("quantity")}
        value={{ qty: 1, unit: "each" }}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    await userEvent.clear(screen.getByLabelText("Field quantity"));
    await userEvent.type(screen.getByLabelText("Field quantity"), "24");
    await userEvent.clear(screen.getByLabelText("Field unit"));
    await userEvent.type(screen.getByLabelText("Field unit"), "carton{Enter}");
    expect(onSave).toHaveBeenCalledWith({ qty: 24, unit: "carton" });
  });

  it("boolean and long text; Escape cancels", async () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const { unmount } = render(
      <FieldEditor meta={meta("boolean")} value={false} onSave={onSave} onCancel={onCancel} />,
    );
    await userEvent.click(screen.getByLabelText("Field"));
    await userEvent.click(screen.getByText("Save"));
    expect(onSave).toHaveBeenLastCalledWith(true);
    unmount();
    render(<FieldEditor meta={meta("longtext")} value="old" onSave={onSave} onCancel={onCancel} />);
    await userEvent.type(screen.getByLabelText("Field"), " note{Escape}");
    expect(onCancel).toHaveBeenCalled();
  });
});
