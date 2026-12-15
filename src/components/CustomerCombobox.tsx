import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, ChevronDown, MoreHorizontal, Search, X } from 'lucide-react';
import { Customer, formatCurrency } from '../types/cms';

interface CustomerComboboxProps {
  customers: Customer[];
  value: string;
  onChange: (customerId: string) => void;
  disabled?: boolean;
  required?: boolean;
  allowAll?: boolean;
  allLabel?: string;
  placeholder?: string;
  compact?: boolean;
  showTier?: boolean;
  projectsCountByCustomer?: Record<string, number>;
}

export const CustomerCombobox: React.FC<CustomerComboboxProps> = ({
  customers,
  value,
  onChange,
  disabled = false,
  required = false,
  allowAll = false,
  allLabel = 'All Customers',
  placeholder = 'Select customer account...',
  compact = false,
  showTier = true,
  projectsCountByCustomer,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownSearchRef = useRef<HTMLInputElement>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === value) || null,
    [customers, value]
  );

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        (c.code || '').toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.contactPerson.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.loyaltyTier.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q) ||
        (c.blacklistReason || '').toLowerCase().includes(q)
    );
  }, [customers, query]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const timer = window.setTimeout(() => {
      dropdownSearchRef.current?.focus();
    }, 20);
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [dropdownOpen]);

  const handleSelect = (nextId: string) => {
    onChange(nextId);
    setDropdownOpen(false);
    setModalOpen(false);
    setQuery('');
  };

  const formatCustomerLabel = (c: Customer) => {
    const parts: string[] = [];
    if (c.code) parts.push(`${c.code} —`);
    parts.push(c.companyName);
    if (c.status === 'Blacklisted') {
      parts.push('[Blacklisted · Service Stopped]');
    } else if (projectsCountByCustomer) {
      parts.push(`(${projectsCountByCustomer[c.id] ?? 0})`);
    } else if (showTier) {
      parts.push(`(${c.loyaltyTier})`);
    }
    return parts.join(' ');
  };

  const buttonText =
    allowAll && value === 'ALL'
      ? allLabel
      : selectedCustomer
        ? formatCustomerLabel(selectedCustomer)
        : placeholder;

  const selectedBlacklisted = selectedCustomer?.status === 'Blacklisted';

  return (
    <div ref={containerRef} className="relative">
      {required && !allowAll && (
        <input
          type="text"
          required
          value={selectedCustomer ? selectedCustomer.id : ''}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}

      <div className="flex items-stretch gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setQuery('');
            setDropdownOpen((prev) => !prev);
          }}
          className={`flex-1 min-w-0 flex items-center justify-between gap-2 text-left border rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60 transition-colors ${
            selectedBlacklisted
              ? 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
          } ${compact ? 'px-3 py-1.5 text-xs font-medium' : 'px-3 py-2 text-sm'}`}
        >
          <span
            className={`truncate inline-flex items-center gap-1.5 ${
              !selectedCustomer && !(allowAll && value === 'ALL') ? 'text-slate-400' : ''
            }`}
          >
            {selectedBlacklisted && <Ban className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />}
            <span className="truncate">{buttonText}</span>
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setDropdownOpen(false);
            setQuery('');
            setModalOpen(true);
          }}
          className={`shrink-0 inline-flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 ${
            compact ? 'px-2 py-1.5 text-xs' : 'px-2.5 py-2 text-xs font-medium'
          }`}
          title="Browse & Search Customer Accounts (COA)"
          aria-label="Search Customer Account"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>

      {/* Inline Searchable Combobox Popover */}
      {dropdownOpen && (
        <div className="absolute left-0 right-0 mt-1 z-40 min-w-[280px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={dropdownSearchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setDropdownOpen(false);
                  } else if (e.key === 'Enter' && filteredCustomers.length > 0) {
                    e.preventDefault();
                    handleSelect(filteredCustomers[0].id);
                  }
                }}
                placeholder="Search customer code, name, contact, mobile..."
                className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus:border-slate-400"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {allowAll && !query.trim() && (
              <button
                type="button"
                onClick={() => handleSelect('ALL')}
                className={`w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 ${
                  value === 'ALL'
                    ? 'bg-slate-100 dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                {allLabel}
              </button>
            )}
            {filteredCustomers.map((c) => {
              const isSelected = c.id === value;
              const isBlacklisted = c.status === 'Blacklisted';
              const projCount = projectsCountByCustomer ? projectsCountByCustomer[c.id] ?? 0 : undefined;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleSelect(c.id)}
                  className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 ${
                    isSelected ? 'bg-slate-100 dark:bg-slate-800/80' : ''
                  } ${isBlacklisted ? 'bg-red-50/50 dark:bg-red-950/20' : ''}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 truncate">
                      {isBlacklisted && <Ban className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />}
                      <span className="truncate">{c.companyName}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">
                      {c.code || '—'} · {c.contactPerson || '—'} · {c.mobile || '—'}
                    </div>
                    {isBlacklisted && (
                      <div className="text-[11px] text-red-600 dark:text-red-400 truncate mt-0.5">
                        Service Stopped{c.blacklistReason ? `: ${c.blacklistReason}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-[11px] font-medium ${
                        isBlacklisted
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isBlacklisted
                        ? 'Blacklisted'
                        : projCount !== undefined
                          ? `${projCount} proj`
                          : c.loyaltyTier}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-slate-500">
                      {formatCurrency(c.balance ?? c.openingBalance)}
                    </div>
                  </div>
                </button>
              );
            })}
            {filteredCustomers.length === 0 && (
              <div className="p-4 text-center text-xs text-slate-500">
                No matching customer accounts found.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cashbook-Style Customer Lookup Modal ("..." Button) */}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Select Customer Account (Level 3 COA)
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setModalOpen(false);
                  } else if (e.key === 'Enter' && filteredCustomers.length > 0) {
                    e.preventDefault();
                    handleSelect(filteredCustomers[0].id);
                  }
                }}
                placeholder="Search by code (e.g. 01-002-0001), company, contact or mobile..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              />
            </div>

            <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
              {allowAll && !query.trim() && (
                <button
                  type="button"
                  onClick={() => handleSelect('ALL')}
                  className={`w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-3 text-xs ${
                    value === 'ALL' ? 'bg-slate-100 dark:bg-slate-800 font-semibold' : ''
                  }`}
                >
                  <span>{allLabel}</span>
                </button>
              )}
              {filteredCustomers.map((c) => {
                const isSelected = c.id === value;
                const isBlacklisted = c.status === 'Blacklisted';
                const projCount = projectsCountByCustomer ? projectsCountByCustomer[c.id] ?? 0 : undefined;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelect(c.id)}
                    className={`w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-3 text-xs ${
                      isSelected ? 'bg-slate-100 dark:bg-slate-800/80' : ''
                    } ${isBlacklisted ? 'bg-red-50/50 dark:bg-red-950/20' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 truncate">
                        {isBlacklisted && <Ban className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />}
                        <span className="truncate">{c.companyName}</span>
                        {isBlacklisted && (
                          <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 shrink-0">
                            · Blacklisted (Service Stopped)
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-slate-500 truncate">
                        {c.code || '—'} · {c.loyaltyTier}
                        {c.contactPerson ? ` · ${c.contactPerson}` : ''}
                        {c.mobile ? ` · ${c.mobile}` : ''}
                        {projCount !== undefined ? ` · ${projCount} project(s)` : ''}
                      </div>
                      {isBlacklisted && c.blacklistReason && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 truncate mt-0.5">
                          Reason: {c.blacklistReason}
                        </div>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                      {formatCurrency(c.balance ?? c.openingBalance)}
                    </span>
                  </button>
                );
              })}
              {filteredCustomers.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No matching customer accounts found.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
