import React, { useMemo, useState } from 'react';
import {
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  ModulePermissions,
  ServiceItem,
  ServiceType,
  formatCurrency,
} from '../../types/cms';
import { deleteRecord, saveServiceItem } from '../../services/cmsActions';
import { CsvImportModal } from '../CsvImportModal';

interface ServiceItemsViewProps {
  uid: string;
  serviceItems: ServiceItem[];
  permissions: ModulePermissions;
}

const SERVICE_TYPES: ServiceType[] = [
  'Visit',
  'Year Closing',
  'Monthly Backend',
  'Quarterly Backend',
  'Yearly Backend Support',
];

export const ServiceItemsView: React.FC<ServiceItemsViewProps> = ({
  uid,
  serviceItems,
  permissions,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ServiceType>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [form, setForm] = useState({
    itemCode: '',
    itemName: '',
    itemCategory: 'Backend Support',
    serviceType: 'Monthly Backend' as ServiceType,
    description: '',
    rate: '50000',
    isApplicationLicense: false,
    agreementDescription: '',
    termsAndConditions: '',
    status: 'Active' as ServiceItem['status'],
  });

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const openCreate = () => {
    const nextNum = String(serviceItems.length + 1).padStart(3, '0');
    setEditing(null);
    setForm({
      itemCode: `SVC-${nextNum}`,
      itemName: '',
      itemCategory: 'Backend Support',
      serviceType: 'Monthly Backend',
      description: '',
      rate: '50000',
      isApplicationLicense: false,
      agreementDescription: '',
      termsAndConditions: 'Payment due within 15 days in PKR. Subject to standard SoftwareHouse SLA.',
      status: 'Active',
    });
    setModalOpen(true);
  };

  const openEdit = (item: ServiceItem) => {
    setEditing(item);
    setForm({
      itemCode: item.itemCode,
      itemName: item.itemName,
      itemCategory: item.itemCategory,
      serviceType: item.serviceType,
      description: item.description || '',
      rate: String(item.rate),
      isApplicationLicense: Boolean(item.isApplicationLicense),
      agreementDescription: item.agreementDescription || '',
      termsAndConditions: item.termsAndConditions || '',
      status: item.status,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveServiceItem(uid, {
        id: editing?.id,
        itemCode: form.itemCode,
        itemName: form.itemName,
        itemCategory: form.itemCategory,
        serviceType: form.serviceType,
        description: form.description,
        rate: Number(form.rate) || 0,
        isApplicationLicense: form.isApplicationLicense,
        agreementDescription: form.isApplicationLicense ? form.agreementDescription : '',
        termsAndConditions: form.termsAndConditions,
        status: form.status,
      });
      setModalOpen(false);
      showNotice(
        editing
          ? `Updated service item ${form.itemCode} — ${form.itemName}.`
          : `Added service item ${form.itemCode} — ${form.itemName}.`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleImportRows = async (rows: Record<string, string>[]): Promise<number> => {
    let imported = 0;
    for (const row of rows) {
      const name = row.itemName || row.name;
      if (!name) continue;
      const rawType = (row.serviceType || 'Monthly Backend').trim();
      const matchedType: ServiceType =
        SERVICE_TYPES.find((t) => t.toLowerCase() === rawType.toLowerCase()) || 'Monthly Backend';
      const isLic =
        String(row.isApplicationLicense || '').toLowerCase() === 'true' ||
        String(row.isApplicationLicense || '').toLowerCase() === 'yes' ||
        (row.itemCategory || '').toLowerCase().includes('license');

      await saveServiceItem(uid, {
        itemCode: row.itemCode || `SVC-IMP-${String(imported + 1).padStart(3, '0')}`,
        itemName: name,
        itemCategory: row.itemCategory || (isLic ? 'Application License' : 'Backend Support'),
        serviceType: matchedType,
        description: row.description || '',
        rate: Number(row.rate) || 0,
        isApplicationLicense: isLic,
        agreementDescription: row.agreementDescription || '',
        termsAndConditions: row.termsAndConditions || '',
        status: row.status === 'Inactive' ? 'Inactive' : 'Active',
      });
      imported++;
    }
    showNotice(`Imported ${imported} service item(s) into catalog.`);
    return imported;
  };

  const filtered = useMemo(() => {
    return serviceItems.filter((item) => {
      if (typeFilter !== 'ALL' && item.serviceType !== typeFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        item.itemCode.toLowerCase().includes(q) ||
        item.itemName.toLowerCase().includes(q) ||
        item.itemCategory.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    });
  }, [serviceItems, search, typeFilter]);

  return (
    <div className="space-y-6">
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Service Items</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
            {serviceItems.filter((s) => s.status === 'Active').length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Ready for Service Invoices</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Application Licenses</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
            {serviceItems.filter((s) => s.isApplicationLicense).length}
          </div>
          <div className="mt-1 text-xs text-slate-500">With saved License Agreement &amp; T&amp;C</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Backend Support Plans</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
            {serviceItems.filter((s) => s.serviceType.includes('Backend')).length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Monthly, Quarterly &amp; Yearly</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Visits &amp; Year Closing</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
            {serviceItems.filter((s) => s.serviceType === 'Visit' || s.serviceType === 'Year Closing').length}
          </div>
          <div className="mt-1 text-xs text-slate-500">On-site visits &amp; fiscal closing</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, item, category..."
              className="pl-9 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-64 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ServiceType)}
            className="px-3 py-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            <option value="ALL">All Service Types</option>
            {SERVICE_TYPES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.create && (
            <>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> Add Service Item
              </button>
            </>
          )}
        </div>
      </div>

      {/* Service Item Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                <th className="py-3 px-6">Code &amp; Service Item</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Service Type</th>
                <th className="py-3 px-4">Agreement &amp; Terms</th>
                <th className="py-3 px-4 text-right">Rate (PKR)</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {filtered.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-6 max-w-md">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-500">{item.itemCode}</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">{item.itemName}</span>
                    </div>
                    {item.description && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {item.description}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                    {item.itemCategory}
                    <div className="text-slate-400">{item.status}</div>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-slate-400" />
                      {item.serviceType}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                    {item.isApplicationLicense ? (
                      <div className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                        <FileText className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span>Application License Agreement + T&amp;C saved</span>
                      </div>
                    ) : item.termsAndConditions ? (
                      <div className="truncate text-slate-500">T&amp;C: {item.termsAndConditions}</div>
                    ) : (
                      <span className="text-slate-400">Standard terms</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {formatCurrency(item.rate)}
                  </td>
                  <td className="py-3.5 px-6 text-right">
                    <div className="inline-flex items-center gap-2">
                      {permissions.edit && (
                        <button
                          type="button"
                          onClick={() => openEdit(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                      )}
                      {permissions.delete && (
                        <button
                          type="button"
                          onClick={() => deleteRecord('serviceItems', item.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600"
                          title="Delete service item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 px-6 text-center text-sm text-slate-500">
                    No service items match your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Service Item Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-semibold">
                {editing ? `Edit Service Item — ${editing.itemCode}` : 'Create Service Item'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Item Code *
                  </label>
                  <input
                    required
                    value={form.itemCode}
                    onChange={(e) => setForm({ ...form, itemCode: e.target.value })}
                    placeholder="SVC-LIC-01"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Service Item Name *
                  </label>
                  <input
                    required
                    value={form.itemName}
                    onChange={(e) => setForm({ ...form, itemName: e.target.value })}
                    placeholder="e.g. PowerERP Application License"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Item Category *
                  </label>
                  <input
                    required
                    value={form.itemCategory}
                    onChange={(e) => setForm({ ...form, itemCategory: e.target.value })}
                    placeholder="Application License / Backend Support"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Service Type *
                  </label>
                  <select
                    value={form.serviceType}
                    onChange={(e) => setForm({ ...form, serviceType: e.target.value as ServiceType })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {SERVICE_TYPES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Standard Rate (PKR) *
                  </label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.rate}
                    onChange={(e) => setForm({ ...form, rate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Item Description
                </label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Scope of service, visit deliverables, or backend SLA coverage..."
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isApplicationLicense}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        isApplicationLicense: e.target.checked,
                        itemCategory: e.target.checked ? 'Application License' : form.itemCategory,
                      })
                    }
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span className="text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                      Application License Item (Enable Agreement Description)
                    </span>
                    <span className="text-slate-500">
                      Saves a dedicated License Agreement description that auto-populates onto Service Invoices.
                    </span>
                  </span>
                </label>

                {form.isApplicationLicense && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Application License Agreement Description
                    </label>
                    <textarea
                      rows={3}
                      value={form.agreementDescription}
                      onChange={(e) => setForm({ ...form, agreementDescription: e.target.value })}
                      placeholder="LICENSE GRANT & SCOPE: Non-exclusive enterprise deployment terms..."
                      className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Terms &amp; Conditions (Auto-populates on Service Invoice)
                  </label>
                  <textarea
                    rows={3}
                    value={form.termsAndConditions}
                    onChange={(e) => setForm({ ...form, termsAndConditions: e.target.value })}
                    placeholder="1. Payment 100% in PKR...\n2. SLA and IP ownership terms..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as ServiceItem['status'] })}
                  className="px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : editing ? 'Update Service Item' : 'Save Service Item'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <CsvImportModal
        open={importOpen}
        title="Import Service Items (PKR)"
        description="Upload or paste CSV rows to bulk-create service catalog items with rates in PKR and license agreements."
        headers={[
          'itemCode',
          'itemName',
          'itemCategory',
          'serviceType',
          'description',
          'rate',
          'isApplicationLicense',
          'agreementDescription',
          'termsAndConditions',
        ]}
        sampleFilename="powercrm-service-items-template.csv"
        sampleRows={[
          [
            'SVC-LIC-02',
            'PowerPOS Multi-Branch License',
            'Application License',
            'Yearly Backend Support',
            'Annual enterprise POS software license for 10 outlets',
            '450000',
            'true',
            'Granted non-exclusive enterprise POS license across 10 outlets in Pakistan.',
            '100% advance payment in PKR. Annual renewal applies.',
          ],
          [
            'SVC-VST-02',
            'Emergency Server Recovery Visit',
            'Consulting & Visit',
            'Visit',
            'On-site emergency database & server diagnostic visit',
            '35000',
            'false',
            '',
            'Payable upon visit sign-off in PKR.',
          ],
        ]}
        onClose={() => setImportOpen(false)}
        onImport={handleImportRows}
      />
    </div>
  );
};
