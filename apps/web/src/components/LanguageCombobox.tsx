/**
 * Searchable language picker.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import {
  filterLanguageOptions,
  languageLabel,
  languageOptions,
} from "../utils/languagesCatalog";

type Row =
  | { kind: "header"; key: string; label: string }
  | { kind: "option"; key: string; code: string; label: string; pinned: boolean };

type ComboboxProps = {
  /** id for the text input (pair with <label htmlFor>). */
  inputId?: string;
  /** Single-select mode: current code ("" = none/any). */
  value?: string;
  onSelect: (code: string) => void;
  /** Codes hidden from the list (already chosen in the picker). */
  exclude?: readonly string[];
  /** When set, a first "any" option (code "") is offered while not typing. */
  anyLabel?: string;
  placeholder: string;
  /** Picker mode: input empties after each pick. */
  clearOnSelect?: boolean;
  /** Shows a × button while a value is selected. */
  onClear?: () => void;
  clearLabel?: string;
};

/**
 * Accessible typeahead over the full language catalog (ARIA 1.2 combobox).
 * Empty query: "any" (optional), pinned DR languages, then A–Z; typing filters
 * by either language's name, code, or alias (accent-insensitive).
 */
export function LanguageCombobox({
  inputId,
  value = "",
  onSelect,
  exclude,
  anyLabel,
  placeholder,
  clearOnSelect = false,
  onClear,
  clearLabel,
}: ComboboxProps) {
  const { t, lang } = useI18n();
  const autoId = useId();
  const id = inputId ?? `lang-combo-${autoId}`;
  const listId = `${id}-listbox`;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);

  const allOptions = useMemo(() => languageOptions(lang), [lang]);
  const available = useMemo(() => {
    if (!exclude?.length) return allOptions;
    const skip = new Set(exclude);
    return allOptions.filter((o) => !skip.has(o.code));
  }, [allOptions, exclude]);

  const rows: Row[] = useMemo(() => {
    const opt = (o: (typeof available)[number]): Row => ({
      kind: "option",
      key: o.code,
      code: o.code,
      label: o.label,
      pinned: o.pinned,
    });
    if (query.trim()) {
      return filterLanguageOptions(available, query).map(opt);
    }
    const out: Row[] = [];
    if (anyLabel) out.push({ kind: "option", key: "__any", code: "", label: anyLabel, pinned: false });
    const pinned = available.filter((o) => o.pinned);
    const rest = available.filter((o) => !o.pinned);
    if (pinned.length) {
      out.push({ kind: "header", key: "__pinned", label: t("languagesPinnedGroup") });
      out.push(...pinned.map(opt));
    }
    if (rest.length) {
      out.push({ kind: "header", key: "__all", label: t("languagesAllGroup") });
      out.push(...rest.map(opt));
    }
    return out;
  }, [available, query, anyLabel, t]);

  const selectable = useMemo(
    () => rows.map((r, i) => (r.kind === "option" ? i : -1)).filter((i) => i >= 0),
    [rows]
  );

  // Keep the active option valid and visible.
  useEffect(() => {
    if (!open) return;
    if (!selectable.includes(active)) {
      setActive(selectable[0] ?? -1);
      return;
    }
    const el = listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, selectable]);

  function openList() {
    setOpen(true);
    if (!clearOnSelect && value) {
      const idx = rows.findIndex((r) => r.kind === "option" && r.code === value);
      if (idx >= 0) setActive(idx);
    }
  }

  function close() {
    setOpen(false);
    setQuery("");
    setActive(-1);
  }

  function choose(code: string) {
    onSelect(code);
    setQuery("");
    setOpen(false);
    setActive(-1);
    if (!clearOnSelect) inputRef.current?.blur();
  }

  function move(delta: number) {
    if (!selectable.length) return;
    const pos = selectable.indexOf(active);
    const next = pos < 0 ? (delta > 0 ? 0 : selectable.length - 1) : (pos + delta + selectable.length) % selectable.length;
    setActive(selectable[next]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) openList();
        else move(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!open) openList();
        else move(-1);
        break;
      case "Home":
      case "End":
        if (open && selectable.length) {
          e.preventDefault();
          setActive(e.key === "Home" ? selectable[0] : selectable[selectable.length - 1]);
        }
        break;
      case "Enter": {
        if (!open) break; // closed: let Enter submit the form as usual
        e.preventDefault();
        // Fall back to the first match if the highlight hasn't caught up yet.
        const row = rows[selectable.includes(active) ? active : (selectable[0] ?? -1)];
        if (row?.kind === "option") choose(row.code);
        break;
      }
      case "Escape":
        if (open) {
          e.preventDefault();
          close();
        }
        break;
      case "Tab":
        close();
        break;
    }
  }

  const selectedLabel = !clearOnSelect && value ? languageLabel(value, lang) : "";
  const shownValue = open || clearOnSelect ? query : selectedLabel;
  const shownPlaceholder = open
    ? selectedLabel || t("languageSearchPlaceholder")
    : placeholder;
  const activeRow = open ? rows[active] : undefined;

  return (
    <div className={`lang-combo${open ? " is-open" : ""}${onClear && value ? " has-clear" : ""}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        className="lang-combo__input"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeRow ? `${listId}-${activeRow.key}` : undefined}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint={clearOnSelect ? "done" : "search"}
        value={shownValue}
        placeholder={shownPlaceholder}
        onFocus={openList}
        onClick={() => {
          if (!open) openList();
        }}
        onBlur={close}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      {onClear && value ? (
        <button
          type="button"
          className="lang-combo__clear"
          aria-label={clearLabel ?? t("languageClearFilter")}
          title={clearLabel ?? t("languageClearFilter")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onClear();
            close();
          }}
        >
          ×
        </button>
      ) : null}
      <span className="lang-combo__chevron" aria-hidden>
        ▾
      </span>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="lang-combo__list"
          // Keep focus in the input while tapping/clicking options.
          onMouseDown={(e) => e.preventDefault()}
        >
          {rows.length === 0 || selectable.length === 0 ? (
            <li className="lang-combo__empty" role="presentation">
              {available.length === 0 ? t("languagesAllAdded") : t("languagesNoResults")}
            </li>
          ) : (
            rows.map((r, i) =>
              r.kind === "header" ? (
                <li key={r.key} className="lang-combo__group" role="presentation">
                  {r.label}
                </li>
              ) : (
                <li
                  key={r.key}
                  id={`${listId}-${r.key}`}
                  data-row={i}
                  role="option"
                  aria-selected={!clearOnSelect && r.code === value}
                  className={[
                    "lang-combo__option",
                    i === active ? "is-active" : "",
                    !clearOnSelect && r.code === value ? "is-selected" : "",
                    r.code === "" ? "is-any" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(r.code)}
                >
                  <span>{r.label}</span>
                  {r.code && query.trim() ? (
                    <span className="lang-combo__code">{r.code}</span>
                  ) : null}
                </li>
              )
            )
          )}
        </ul>
      )}
    </div>
  );
}

type PickerProps = {
  inputId?: string;
  /** Selected language codes (order preserved). */
  value: string[];
  onChange: (codes: string[]) => void;
};

/** Doctor Area: chips with × to remove + searchable dropdown to add. */
export function LanguagePicker({ inputId, value, onChange }: PickerProps) {
  const { t, lang } = useI18n();
  return (
    <div className="lang-picker">
      {value.length ? (
        <ul className="lang-chips" aria-live="polite">
          {value.map((code) => {
            const label = languageLabel(code, lang);
            return (
              <li key={code} className="lang-chip">
                <span>{label}</span>
                <button
                  type="button"
                  className="lang-chip__remove"
                  aria-label={fillTemplate(t("languageRemove"), { name: label })}
                  title={fillTemplate(t("languageRemove"), { name: label })}
                  onClick={() => onChange(value.filter((c) => c !== code))}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted small lang-picker__empty">{t("languagesNoneSelected")}</p>
      )}
      <LanguageCombobox
        inputId={inputId}
        exclude={value}
        clearOnSelect
        placeholder={t("languageAddPlaceholder")}
        onSelect={(code) => {
          if (code && !value.includes(code)) onChange([...value, code]);
        }}
      />
    </div>
  );
}
