import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';

export interface LocationOptionItem {
  value: string;
  label: string;
  meta?: string;
}

interface SearchableNigeriaLocationSelectProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: LocationOptionItem[];
  placeholder: string;
  searchPlaceholder: string;
  disabled?: boolean;
  emptyText?: string;
  allowCustomValue?: boolean;
  customValueHint?: string;
  allowClear?: boolean;
}

export const SearchableNigeriaLocationSelect: React.FC<SearchableNigeriaLocationSelectProps> = ({
  label,
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  disabled = false,
  emptyText = 'No locations match your search.',
  allowCustomValue = false,
  customValueHint,
  allowClear = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerId = useId();

  const selectedOption = useMemo(() => {
    const exact = options.find((opt) => opt.value === value);
    if (exact) return exact;
    if (allowCustomValue && value.trim()) {
      return { value, label: value, meta: 'Entered manually' };
    }
    return null;
  }, [options, value, allowCustomValue]);

  const trimmedQuery = query.trim();

  const filteredOptions = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.meta && opt.meta.toLowerCase().includes(q))
    );
  }, [options, trimmedQuery]);

  const hasExactMatch = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return false;
    return options.some((opt) => opt.value.toLowerCase() === q || opt.label.toLowerCase() === q);
  }, [options, trimmedQuery]);

  const canUseCustomValue = allowCustomValue && trimmedQuery.length > 0 && !hasExactMatch;

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const selectValue = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <label
        htmlFor={triggerId}
        className="block text-[12px] font-semibold uppercase tracking-wide text-[#6E5C58] mb-1"
      >
        {label}
      </label>

      <div className="relative flex items-center">
        <button
          id={triggerId}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => {
            if (!disabled) setOpen((prev) => !prev);
          }}
          className={`w-full min-h-[46px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
            allowClear && value && !disabled ? 'pr-16' : ''
          } ${
            disabled
              ? 'bg-[#F5ECE7] border-[#E5D5CD] text-[#8C7A75] cursor-not-allowed'
              : 'bg-[#FFF9F6] border-[#E5D5CD] hover:border-[#C44736] text-[#2A1F1D]'
          }`}
        >
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold">
              {selectedOption ? selectedOption.label : placeholder}
            </span>
            {selectedOption?.meta && (
              <span className="block truncate text-[11px] text-[#7D6B67]">
                {selectedOption.meta}
              </span>
            )}
          </div>
          <ChevronDown
            className={`w-4 h-4 shrink-0 text-[#6E5C58] transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>

        {allowClear && value && !disabled && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="absolute right-8 w-7 h-7 rounded-full flex items-center justify-center text-[#7D6B67] hover:bg-[#F2E5DE] hover:text-[#2A1F1D]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-40 rounded-2xl bg-white border border-[#E5D5CD] shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[#F2E5DE] bg-[#FFFDFC] space-y-1.5">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-[#7D6B67] absolute left-3 pointer-events-none" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canUseCustomValue) {
                    e.preventDefault();
                    selectValue(trimmedQuery.slice(0, 100));
                  }
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full min-h-[40px] pl-9 pr-8 rounded-xl border border-[#E5D5CD] bg-[#FFF9F6] text-[14px] text-[#2A1F1D] focus:outline-none focus:ring-2 focus:ring-[#C44736]"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear location search"
                  onClick={() => setQuery('')}
                  className="absolute right-2 w-6 h-6 rounded-full flex items-center justify-center text-[#7D6B67] hover:bg-[#F2E5DE]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {customValueHint && (
              <p className="px-1 text-[11px] text-[#7D6B67] leading-snug">{customValueHint}</p>
            )}
          </div>

          <ul
            role="listbox"
            aria-label={label}
            className="max-h-64 overflow-y-auto divide-y divide-[#FAF3EF]"
          >
            {canUseCustomValue && (
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => selectValue(trimmedQuery.slice(0, 100))}
                  className="w-full min-h-[44px] px-3.5 py-2 text-left flex items-center gap-2 bg-[#FFF5F0] hover:bg-[#FCE9D9] text-[#C44736] transition-colors"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span className="text-[14px] font-semibold truncate">
                    Use &ldquo;{trimmedQuery.slice(0, 100)}&rdquo;
                  </span>
                </button>
              </li>
            )}

            {filteredOptions.length === 0 && !canUseCustomValue ? (
              <li className="px-4 py-4 text-center text-[13px] text-[#7D6B67]">{emptyText}</li>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => selectValue(opt.value)}
                      className={`w-full min-h-[44px] px-3.5 py-2 text-left flex items-center justify-between gap-2 transition-colors ${
                        isSelected
                          ? 'bg-[#FBE8E8] text-[#C44736]'
                          : 'hover:bg-[#FFF5F0] text-[#2A1F1D]'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="block text-[14px] font-medium truncate">{opt.label}</span>
                        {opt.meta && (
                          <span className="block text-[11px] text-[#7D6B67] truncate">
                            {opt.meta}
                          </span>
                        )}
                      </div>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[#C44736]" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
};
