import type { FieldMeta, Money, PreciseMoney } from "@kit/core";
import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from "react";
import { cx } from "./components/primitives";
import {
  formatValue,
  isMoney,
  isPrecise,
  isQuantity,
  moneyInputText,
  parseMoneyInput,
} from "./format";

/** Read-only display of a value with the widget chosen from the schema and format hint. */
export function FieldValue({
  value,
  meta,
  emphasis,
  compact,
}: {
  value: unknown;
  meta?: FieldMeta;
  emphasis?: "nonzero" | "negative";
  compact?: boolean;
}) {
  const text = formatValue(value, meta, { currency: !compact });
  const amount = isMoney(value)
    ? value.amountMinor
    : isPrecise(value)
      ? value.amountMicros
      : typeof value === "number"
        ? value
        : null;
  const strong =
    amount !== null &&
    ((emphasis === "nonzero" && amount !== 0) || (emphasis === "negative" && amount < 0));
  const numeric =
    meta?.format === "money" ||
    meta?.format === "number" ||
    meta?.format === "quantity" ||
    isMoney(value) ||
    isPrecise(value);
  if (meta?.format === "longtext") {
    return (
      <span
        className={cx(
          "text-[var(--muted)]",
          compact ? "block max-w-[220px] truncate" : "line-clamp-3",
        )}
        title={text}
      >
        {text}
      </span>
    );
  }
  return (
    <span
      className={cx(
        numeric && "tabular-nums",
        strong && "font-semibold text-[var(--bad)]",
        text === "—" && "text-[var(--muted)]",
      )}
      data-format={meta?.format}
    >
      {text}
    </span>
  );
}

export interface FieldEditorProps {
  meta: FieldMeta;
  value: unknown;
  onSave: (value: unknown) => void;
  onCancel: () => void;
  /** Currency for money fields that are currently empty. */
  defaultCurrency?: string;
}

/**
 * Inline editor for one field. Enter saves, Escape cancels. Money is typed as a decimal and
 * stored as integer minor units.
 */
export function FieldEditor({
  meta,
  value,
  onSave,
  onCancel,
  defaultCurrency = "USD",
}: FieldEditorProps) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>(null);
  const currency = isMoney(value) || isPrecise(value) ? value.currency : defaultCurrency;
  const initial = (() => {
    if (meta.format === "money") return moneyInputText(value as Money | PreciseMoney | null);
    if (meta.format === "quantity") return isQuantity(value) ? String(value.qty) : "";
    if (value === null || value === undefined) return "";
    return String(value);
  })();
  const [text, setText] = useState(initial);
  const [unit, setUnit] = useState(isQuantity(value) ? value.unit : "");
  const [checked, setChecked] = useState(value === true);
  const [error, setError] = useState("");
  useEffect(() => ref.current?.focus(), []);

  const save = () => {
    switch (meta.format) {
      case "money": {
        if (!text.trim()) return meta.nullable ? onSave(null) : setError("An amount is required");
        if (isPrecise(value)) {
          const micros = parseMoneyInput(text, "XXX6");
          if (micros === null) return setError("Type an amount like 0.1250");
          return onSave({ amountMicros: micros, currency });
        }
        const minor = parseMoneyInput(text, currency);
        if (minor === null) return setError("Type an amount like 1284.50");
        return onSave({ amountMinor: minor, currency });
      }
      case "number": {
        if (!text.trim()) return meta.nullable ? onSave(null) : setError("A number is required");
        const n = Number(text);
        return Number.isFinite(n) ? onSave(n) : setError("Type a number");
      }
      case "quantity": {
        const n = Number(text);
        if (!Number.isFinite(n) || !unit.trim()) return setError("Type a quantity and a unit");
        return onSave({ qty: n, unit: unit.trim() });
      }
      case "boolean":
        return onSave(checked);
      case "date":
        if (!text) return meta.nullable ? onSave(null) : setError("A date is required");
        return /^\d{4}-\d{2}-\d{2}$/.test(text) ? onSave(text) : setError("Use YYYY-MM-DD");
      default:
        return onSave(text === "" && meta.nullable ? null : text);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") onCancel();
    if (e.key === "Enter" && (meta.format !== "longtext" || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    }
  };
  const inputClass =
    "w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-sm focus:border-[var(--accent)] focus:outline-none";

  let control: ReactElement;
  switch (meta.format) {
    case "enum":
      control = (
        <select
          ref={ref}
          aria-label={meta.label}
          className={inputClass}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        >
          {meta.nullable && <option value="">—</option>}
          {(meta.enumValues ?? []).map((v) => (
            <option key={v} value={v}>
              {formatValue(v, { format: "enum" })}
            </option>
          ))}
        </select>
      );
      break;
    case "boolean":
      control = (
        <input
          ref={ref}
          aria-label={meta.label}
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          onKeyDown={onKey}
        />
      );
      break;
    case "longtext":
      control = (
        <textarea
          ref={ref}
          aria-label={meta.label}
          className={cx(inputClass, "min-h-16")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
      );
      break;
    case "quantity":
      control = (
        <span className="flex gap-1">
          <input
            ref={ref}
            aria-label={`${meta.label} quantity`}
            inputMode="decimal"
            className={inputClass}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          <input
            aria-label={`${meta.label} unit`}
            className={cx(inputClass, "w-20")}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            onKeyDown={onKey}
          />
        </span>
      );
      break;
    default:
      control = (
        <span className="flex items-center gap-1">
          <input
            ref={ref}
            aria-label={meta.label}
            type={meta.format === "date" ? "date" : "text"}
            inputMode={meta.format === "money" || meta.format === "number" ? "decimal" : undefined}
            className={inputClass}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          {meta.format === "money" && (
            <span className="text-xs text-[var(--muted)]">{currency}</span>
          )}
        </span>
      );
  }
  return (
    <span className="flex flex-col gap-1">
      {control}
      <span className="flex items-center gap-2 text-xs text-[var(--muted)]">
        <button type="button" className="font-medium text-[var(--accent)]" onClick={save}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        {error && (
          <span role="alert" className="text-[var(--bad)]">
            {error}
          </span>
        )}
      </span>
    </span>
  );
}
