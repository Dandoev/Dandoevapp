'use client';

import { useState, useEffect } from 'react';
import { X, Loader2, Bike, CheckCircle2, Upload } from 'lucide-react';
import { adminFetch } from '@/lib/admin-fetch';

interface BikeModalProps {
  bike?: any; // If present, we are editing
  onClose: () => void;
  onSave: (savedBike?: any) => void;
}

export default function BikeModal({ bike, onClose, onSave }: BikeModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: '',
    brand: 'DandoEv',
    model: '2026',
    description: '',
    price: '',
    category: 'Commercial Delivery',
    stockQuantity: '10',
    availability: 'in_stock',
    bnplEligible: true,
    bnplMinDownPayment: '15',
    images: [] as string[],
  });
  const [uploadingImage, setUploadingImage] = useState(false);

  useEffect(() => {
    if (bike) {
      setForm({
        name: bike.name || '',
        brand: bike.brand || 'DandoEv',
        model: bike.model || '2026',
        description: bike.description || '',
        price: bike.price ? bike.price.toString() : '',
        category: bike.category || 'Commercial Delivery',
        stockQuantity: bike.stockQuantity !== undefined ? bike.stockQuantity.toString() : '10',
        availability: bike.availability || 'in_stock',
        bnplEligible: bike.bnplEligible !== undefined ? bike.bnplEligible : true,
        bnplMinDownPayment: bike.bnplMinDownPayment ? bike.bnplMinDownPayment.toString() : '15',
        images: Array.isArray(bike.images) ? bike.images : [],
      });
    }
  }, [bike]);

  const u = (field: string, value: any) => setForm((prev) => ({ ...prev, [field]: value }));

  const uploadImage = async (file?: File) => {
    if (!file) return;
    setUploadingImage(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await adminFetch('/api/admin/bikes/images', { method: 'POST', body: formData });
      const result = await response.json();
      if (!response.ok || !result.data?.url) throw new Error(result.error || 'Image upload failed');
      setForm((current) => ({ ...current, images: [...current.images, result.data.url] }));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Image upload failed');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const payload = {
      ...(bike || {}),
      ...form,
      price: parseFloat(form.price) || 0,
      stockQuantity: parseInt(form.stockQuantity, 10) || 0,
      bnplMinDownPayment: parseInt(form.bnplMinDownPayment, 10) || 0,
    };

    try {
      const url = bike ? `/api/admin/bikes/${bike.id}` : '/api/admin/bikes';
      const method = bike ? 'PUT' : 'POST';
      const accessToken = typeof window !== 'undefined' ? window.localStorage.getItem('token') : null;

      const res = await adminFetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = await res.json();
        onSave(data.data || data);
        onClose();
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'The bike could not be saved.');
      }
    } catch {
      setError('Network error. The fleet record was not changed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-50 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="min-h-screen w-full bg-white flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-5 py-5 backdrop-blur sm:px-8">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#006b5b]/10 text-[#006b5b]">
              <Bike className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#006b5b]">Fleet inventory</p>
                <h2 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                  {bike ? `Edit ${bike.name}` : 'Add a new e-bike'}
                </h2>
                <p className="mt-1 hidden text-sm text-slate-500 sm:block">
                  Manage pricing, availability, stock, and BNPL eligibility in one place.
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="shrink-0 rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close bike editor"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mx-auto w-full max-w-6xl flex-1 space-y-8 px-5 py-7 text-sm sm:px-8 sm:py-10">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}

          <section>
            <div className="mb-4">
              <h3 className="text-base font-extrabold text-slate-900">Basic information</h3>
              <p className="mt-1 text-xs text-slate-500">Use the customer-facing product name exactly as it should appear in the shop.</p>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Model Name <span className="text-rose-500">*</span>
              </label>
              <input
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                required
                value={form.name}
                onChange={(e) => u('name', e.target.value)}
                placeholder="e.g. Dando S-Cargo Dual-Battery"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Manufacturer Brand <span className="text-rose-500">*</span>
              </label>
              <input
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                required
                value={form.brand}
                onChange={(e) => u('brand', e.target.value)}
                placeholder="e.g. DandoEv"
              />
            </div>
            </div>
          </section>

          <section className="border-t border-slate-100 pt-7">
            <h3 className="text-base font-extrabold text-slate-900">Product images</h3>
            <p className="mb-4 mt-1 text-xs text-slate-500">Upload JPEG or PNG images, up to 5 MB each. The first image is the shop cover.</p>
            <div className="flex flex-wrap gap-3">
              {form.images.map((url, index) => (
                <div key={`${url}-${index}`} className="relative h-44 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                  {/* Catalog image URLs are produced by the authenticated upload endpoint. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`${form.name || 'Bike'} image ${index + 1}`} className="h-full w-full object-contain" />
                  <button type="button" onClick={() => u('images', form.images.filter((_, i) => i !== index))} className="absolute right-1 top-1 rounded-full bg-white p-1 text-slate-700 shadow" aria-label={`Remove image ${index + 1}`}><X className="h-4 w-4" /></button>
                </div>
              ))}
              {form.images.length < 8 && <label className="flex h-44 w-56 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 text-sm font-semibold text-slate-600 transition hover:border-indigo-400 hover:bg-indigo-50/40">
                {uploadingImage ? <Loader2 className="h-7 w-7 animate-spin" /> : <Upload className="h-7 w-7" />}
                {uploadingImage ? 'Uploading' : 'Add image'}
                <input type="file" accept="image/jpeg,image/png" className="sr-only" disabled={uploadingImage} onChange={(event) => { void uploadImage(event.target.files?.[0]); event.target.value = ''; }} />
              </label>}
            </div>
          </section>

          <section className="border-t border-slate-100 pt-7">
            <div className="mb-4">
              <h3 className="text-base font-extrabold text-slate-900">Classification</h3>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Model Year / Code</label>
              <input
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                value={form.model}
                onChange={(e) => u('model', e.target.value)}
                placeholder="e.g. 2026-GEN3"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Fleet Category</label>
              <select
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                value={form.category}
                onChange={(e) => u('category', e.target.value)}
              >
                <option value="Commercial Delivery">Commercial Delivery</option>
                <option value="Executive Commuter">Executive Commuter</option>
                <option value="Heavy-Duty Cargo">Heavy-Duty Cargo</option>
                <option value="All-Terrain Utility">All-Terrain Utility</option>
              </select>
            </div>
            </div>
          </section>

          <section className="border-t border-slate-100 pt-7">
            <div className="mb-4">
              <h3 className="text-base font-extrabold text-slate-900">Pricing and availability</h3>
              <p className="mt-1 text-xs text-slate-500">These values drive the shop, checkout, and inventory availability.</p>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Cash Price (₦) <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                required
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                value={form.price}
                onChange={(e) => u('price', e.target.value)}
                placeholder="1350000"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Hub Stock Qty <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                required
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                value={form.stockQuantity}
                onChange={(e) => u('stockQuantity', e.target.value)}
                placeholder="15"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Availability</label>
              <select
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#006b5b]"
                value={form.availability}
                onChange={(e) => u('availability', e.target.value)}
              >
                <option value="in_stock">In Stock</option>
                <option value="out_of_stock">Out of Stock</option>
                <option value="pre_order">Pre-Order</option>
              </select>
            </div>
            </div>
          </section>

          <section className="border-t border-slate-100 pt-7">
            <h3 className="mb-4 text-base font-extrabold text-slate-900">Product description</h3>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Technical Specifications & Description
            </label>
            <textarea
              rows={3}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#006b5b]"
              value={form.description}
              onChange={(e) => u('description', e.target.value)}
              placeholder="Dual 60V LiFePO4 swappable battery architecture, 140km urban range, integrated GPS immobilizer..."
            />
          </section>

          <section className="flex flex-col justify-between gap-4 rounded-2xl border border-[#006b5b]/15 bg-[#006b5b]/5 p-5 sm:flex-row sm:items-center">
            <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-900">
              <input
                type="checkbox"
                checked={form.bnplEligible}
                onChange={(e) => u('bnplEligible', e.target.checked)}
                className="w-4 h-4 accent-[#006b5b] rounded"
              />
              <span>Eligible for BNPL Installment Financing</span>
            </label>
            {form.bnplEligible && (
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-bold text-slate-600">Min Down Payment (%):</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.bnplMinDownPayment}
                  onChange={(e) => u('bnplMinDownPayment', e.target.value)}
                  className="w-20 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-900 text-center"
                />
              </div>
            )}
          </section>

          <div className="sticky bottom-0 -mx-5 flex gap-3 border-t border-slate-200 bg-white/95 px-5 py-4 backdrop-blur sm:-mx-8 sm:px-8">
            <button
              type="button"
              onClick={onClose}
              disabled={loading || uploadingImage}
              className="w-1/3 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || uploadingImage}
              className="w-2/3 cursor-pointer rounded-xl bg-[#006b5b] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#005a4c]"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Saving Fleet Asset...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" /> {bike ? 'Save Asset Changes' : 'Add E-Bike to Fleet'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
