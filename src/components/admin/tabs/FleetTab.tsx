'use client';

import React, { useEffect, useState } from 'react';
import {
  Bike,
  Plus,
  BatteryCharging,
  Zap,
  CheckCircle2,
  AlertCircle,
  Edit2,
  Trash2,
  Search,
  Filter,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '@/components/ui/table';
import { formatNaira } from '@/lib/utils';
import { adminFetch } from '@/lib/admin-fetch';

interface FleetTabProps {
  bikes: any[];
  loadingBikes: boolean;
  onOpenAddModal: () => void;
  onOpenEditModal: (bike: any) => void;
  onDeleteBike: (id: string) => void;
}

export default function FleetTab({
  bikes,
  loadingBikes,
  onOpenAddModal,
  onOpenEditModal,
  onDeleteBike,
}: FleetTabProps) {
  const [filter, setFilter] = useState<'all' | 'in_stock' | 'out_of_stock'>('all');
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<{ orders: any[]; loans: any[] }>({ orders: [], loans: [] });
  const [recordsError, setRecordsError] = useState('');
  const [loadingRecords, setLoadingRecords] = useState(true);

  useEffect(() => {
    let active = true;
    adminFetch('/api/admin/fleet-records', { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Fleet records could not be loaded');
        if (active) setRecords(body.data);
      })
      .catch((error) => { if (active) setRecordsError(error instanceof Error ? error.message : 'Fleet records could not be loaded'); })
      .finally(() => { if (active) setLoadingRecords(false); });
    return () => { active = false; };
  }, []);

  const filteredBikes = bikes.filter((b) => {
    if (filter === 'in_stock' && b.stockQuantity <= 0) return false;
    if (filter === 'out_of_stock' && b.stockQuantity > 0) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        b.name?.toLowerCase().includes(q) ||
        b.brand?.toLowerCase().includes(q) ||
        b.model?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalUnits = bikes.reduce((acc, b) => acc + (b.stockQuantity || 0), 0);
  const paidOrders = records.orders.filter((order) => order.status !== 'pending');
  const soldUnits = paidOrders.filter((order) => !order.isPreorder).reduce((sum, order) => sum + order.quantity, 0);
  const assignedUnits = records.loans.filter((loan) => Boolean(loan.bikeSerialNumber)).length;
  const preorderUnits = records.orders.filter((order) => order.isPreorder).reduce((sum, order) => sum + order.quantity, 0);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Fleet Stats Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Fleet Stock</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1">{totalUnits} units</h3>
            </div>
            <div className="rounded-lg p-2.5 bg-indigo-50 text-[#021064]">
              <Bike className="h-5 w-5" />
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-2">Current product inventory</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Sold outright</p>
              <h3 className="text-2xl font-bold text-teal-700 mt-1">{soldUnits} bikes</h3>
            </div>
            <div className="rounded-lg p-2.5 bg-teal-50 text-teal-700">
              <BatteryCharging className="h-5 w-5" />
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-2">Paid, non-preorder bike orders</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Assigned / preordered</p>
              <h3 className="text-2xl font-bold text-emerald-700 mt-1">{assignedUnits} / {preorderUnits}</h3>
            </div>
            <div className="rounded-lg p-2.5 bg-emerald-50 text-emerald-700">
              <Zap className="h-5 w-5" />
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-2">Bike serials assigned / preorder units requested</p>
        </Card>
      </div>

      {/* Action & Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          {['all', 'in_stock', 'out_of_stock'].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f as any)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-all cursor-pointer ${
                filter === f
                  ? 'bg-[#021064] text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {f.replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search bike brand/model..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#021064] focus:outline-none"
            />
          </div>

          <Button
            size="sm"
            variant="primary"
            onClick={onOpenAddModal}
            className="text-xs font-semibold whitespace-nowrap gap-1.5"
          >
            <Plus className="h-4 w-4" />
            <span>Add New E-Bike</span>
          </Button>
        </div>
      </div>

      {/* Fleet Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>E-Bike &amp; Specs</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Cash Price</TableHead>
                <TableHead>Stock Level</TableHead>
                <TableHead>Battery</TableHead>
                <TableHead>BNPL Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loadingBikes ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-slate-400">
                    Loading fleet inventory...
                  </TableCell>
                </TableRow>
              ) : filteredBikes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-slate-400">
                    No e-bikes found matching criteria.
                  </TableCell>
                </TableRow>
              ) : (
                filteredBikes.map((bike) => (
                  <TableRow key={bike.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 overflow-hidden rounded-lg bg-slate-100 flex items-center justify-center text-[#021064]">
                          {bike.images?.[0] ? <img src={bike.images[0]} alt="" className="h-full w-full object-contain" /> : <Bike className="h-5 w-5" />}
                        </div>
                        <div>
                          <div className="font-bold text-slate-900">{bike.name}</div>
                          <div className="text-xs text-slate-500 font-medium">
                            {bike.brand} {bike.model}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-slate-600">
                      {bike.category || 'Commercial Delivery'}
                    </TableCell>
                    <TableCell className="font-bold text-slate-900">
                      {formatNaira(bike.price)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${
                          bike.stockQuantity > 5
                            ? 'bg-emerald-50 text-emerald-800'
                            : bike.stockQuantity > 0
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-red-50 text-red-800'
                        }`}
                      >
                        {bike.stockQuantity} in stock
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-xs text-teal-800 font-medium">
                        <BatteryCharging className="h-3.5 w-3.5 text-teal-600" />
                        <span>{bike.batteryCapacity ? `${bike.batteryCapacity} Wh` : 'Not specified'}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {bike.bnplEligible ? (
                        <Badge variant="success" className="text-[10px]">BNPL Eligible</Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">Outright Only</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenEditModal(bike)}
                          className="h-8 px-2 text-xs font-semibold text-slate-700 hover:text-slate-900"
                        >
                          <Edit2 className="h-3.5 w-3.5 mr-1" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDeleteBike(bike.id)}
                          className="h-8 px-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card className="p-5">
        <h3 className="text-lg font-bold text-slate-900">Sold, assigned &amp; preordered bikes</h3>
        <p className="mb-4 text-sm text-slate-500">Live customer records from paid orders and approved BNPL assignments. Pending preorders are shown separately.</p>
        {loadingRecords ? <p className="text-sm text-slate-500">Loading records…</p> : recordsError ? <p role="alert" className="text-sm text-red-700">{recordsError}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead><tr className="border-b text-xs uppercase tracking-wide text-slate-500"><th className="py-3">Bike</th><th>Customer</th><th>Record</th><th>Status</th><th>Quantity / serial</th><th>Date</th></tr></thead>
              <tbody>
                {records.orders.map((order) => <tr key={`order-${order.id}`} className="border-b border-slate-100">
                  <td className="py-3 font-semibold">{order.items.length ? order.items.map((item: any) => `${item.bike?.name || 'Bike'} ×${item.quantity}`).join(', ') : order.bike?.name}</td>
                  <td>{order.user.firstName} {order.user.lastName}<span className="block text-xs text-slate-500">{order.user.email}</span></td>
                  <td>{order.isPreorder ? 'Preorder' : 'Outright sale'}</td><td className="capitalize">{order.status === 'pending' ? 'Awaiting payment' : order.status}</td>
                  <td>{order.quantity}</td><td>{new Date(order.createdAt).toLocaleDateString()}</td>
                </tr>)}
                {records.loans.map((loan) => <tr key={`loan-${loan.id}`} className="border-b border-slate-100">
                  <td className="py-3 font-semibold">{loan.bike.name}</td>
                  <td>{loan.user.firstName} {loan.user.lastName}<span className="block text-xs text-slate-500">{loan.user.email}</span></td>
                  <td>BNPL assignment</td><td className="capitalize">{loan.status}</td>
                  <td>{loan.bikeSerialNumber || 'Serial pending'}</td><td>{loan.approvedAt ? new Date(loan.approvedAt).toLocaleDateString() : '—'}</td>
                </tr>)}
                {!records.orders.length && !records.loans.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No paid bike orders, assignments, or preorders yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
