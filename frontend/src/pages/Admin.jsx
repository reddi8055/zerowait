import { useState, useEffect, useCallback } from 'react';
import {
  Users, Store, CalendarCheck, PlusCircle, Trash2, Edit3,
  MapPin, Mail, User, RefreshCw, Eye, X
} from 'lucide-react';
import { API } from '@/lib/api';
import ImageUpload from '@/components/ui/ImageUpload';
import {
  DEFAULT_RESTAURANT_COVER,
  getRestaurantCoverUrl,
  getRestaurantLogoUrl,
  resolveImageUrl,
} from '@/lib/utils';

const INITIAL_FORM = {
  name: '',
  ownerName: '',
  cuisineType: '',
  ownerEmail: '',
  ownerPassword: '',
  address: '',
  city: '',
  description: '',
  numTables: 5,
  mapX: 500,
  mapY: 500,
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AdminDashboard() {
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [manageMsg, setManageMsg] = useState({ type: '', text: '' });
  const [stats, setStats] = useState({ totalRestaurants: 0, activeUsers: 0, bookingsToday: 0 });
  const [restaurants, setRestaurants] = useState([]);
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [createCoverFile, setCreateCoverFile] = useState(null);
  const [createLogoFile, setCreateLogoFile] = useState(null);
  const [createUploadKey, setCreateUploadKey] = useState(0);

  // Inspect / Edit / Delete modal states
  const [viewingRestaurant, setViewingRestaurant] = useState(null);
  const [editingRestaurant, setEditingRestaurant] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [editCoverFile, setEditCoverFile] = useState(null);
  const [editLogoFile, setEditLogoFile] = useState(null);
  const [editMediaKey, setEditMediaKey] = useState(0);
  const [editMediaBusy, setEditMediaBusy] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteRest, setConfirmDeleteRest] = useState(null);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/admin/stats`, { credentials: 'include' });
      const data = await res.json();
      if (res.ok) setStats(data);
    } catch (err) {
      console.error('Failed to fetch stats:', err);
    }
  }, []);

  const fetchRestaurants = useCallback(async (showSpinner = true) => {
    if (showSpinner) setListLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/restaurants`, { credentials: 'include' });
      const data = await res.json();
      if (res.ok && Array.isArray(data)) {
        setRestaurants(data);
      } else {
        setManageMsg({ type: 'error', text: data.error || 'Failed to load restaurants.' });
      }
    } catch (err) {
      console.error('Failed to fetch restaurants:', err);
      setManageMsg({ type: 'error', text: 'Could not reach the server to load restaurants.' });
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [statsRes, restRes] = await Promise.all([
          fetch(`${API}/api/admin/stats`, { credentials: 'include' }),
          fetch(`${API}/api/admin/restaurants`, { credentials: 'include' }),
        ]);
        if (!active) return;
        const [statsData, restData] = await Promise.all([statsRes.json(), restRes.json()]);
        if (statsRes.ok) setStats(statsData);
        if (restRes.ok && Array.isArray(restData)) {
          setRestaurants(restData);
        } else if (!restRes.ok) {
          setManageMsg({ type: 'error', text: restData.error || 'Failed to load restaurants.' });
        }
      } catch (err) {
        if (active) {
          console.error('Failed to load admin data:', err);
          setManageMsg({ type: 'error', text: 'Could not reach the server to load restaurants.' });
        }
      } finally {
        if (active) setListLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const validateCreateForm = () => {
    if (!formData.name.trim()) return 'Restaurant name is required.';
    if (!formData.ownerName.trim()) return 'Restaurant owner name is required.';
    if (!formData.cuisineType.trim()) return 'Cuisine type is required.';
    if (!formData.ownerEmail.trim() || !EMAIL_REGEX.test(formData.ownerEmail.trim())) {
      return 'Please enter a valid owner email address.';
    }
    if (!formData.ownerPassword || formData.ownerPassword.length < 6) {
      return 'Initial password must be at least 6 characters.';
    }
    const tablesNum = Number(formData.numTables);
    if (!Number.isInteger(tablesNum) || tablesNum < 1) {
      return 'Number of tables must be at least 1.';
    }
    if (!Number.isFinite(Number(formData.mapX)) || !Number.isFinite(Number(formData.mapY))) {
      return 'Map X and Y coordinates must be valid numbers.';
    }
    return '';
  };

  const handleCreateRestaurant = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    const validationError = validateCreateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('name', formData.name.trim());
      fd.append('ownerName', formData.ownerName.trim());
      fd.append('cuisineType', formData.cuisineType.trim());
      fd.append('ownerEmail', formData.ownerEmail.trim());
      fd.append('ownerPassword', formData.ownerPassword);
      fd.append('address', formData.address.trim());
      fd.append('city', formData.city.trim());
      fd.append('description', formData.description.trim());
      fd.append('numTables', String(Number(formData.numTables)));
      fd.append('capacity', String(Number(formData.numTables)));
      fd.append('mapX', String(Number(formData.mapX)));
      fd.append('mapY', String(Number(formData.mapY)));
      if (createCoverFile) fd.append('coverImage', createCoverFile);
      if (createLogoFile) fd.append('logo', createLogoFile);

      const res = await fetch(`${API}/api/restaurants`, {
        credentials: 'include',
        method: 'POST',
        body: fd,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create restaurant');

      setSuccess(`Successfully created "${formData.name.trim()}" and owner account (${formData.ownerEmail.trim()})!`);
      setFormData(INITIAL_FORM);
      setCreateCoverFile(null);
      setCreateLogoFile(null);
      setCreateUploadKey((k) => k + 1);
      await Promise.all([fetchStats(), fetchRestaurants()]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const openEditModal = (rest) => {
    setManageMsg({ type: '', text: '' });
    setEditCoverFile(null);
    setEditLogoFile(null);
    setEditMediaKey((k) => k + 1);
    setEditingRestaurant(rest);
    setEditForm({
      name: rest.name || '',
      ownerName: rest.ownerId?.name || '',
      cuisineType: rest.cuisineType || '',
      address: rest.address || '',
      city: rest.city || '',
      description: rest.description || '',
      numTables: rest.tableCount || rest.capacity || 1,
      mapX: rest.mapX ?? 500,
      mapY: rest.mapY ?? 500,
      isOpen: rest.isOpen ?? true,
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingRestaurant) return;

    if (!editForm.name.trim() || !editForm.ownerName.trim() || !editForm.cuisineType.trim()) {
      setManageMsg({ type: 'error', text: 'Name, owner name, and cuisine type are required.' });
      return;
    }

    setSavingEdit(true);
    setManageMsg({ type: '', text: '' });
    try {
      const fd = new FormData();
      fd.append('name', editForm.name.trim());
      fd.append('ownerName', editForm.ownerName.trim());
      fd.append('cuisineType', editForm.cuisineType.trim());
      fd.append('address', editForm.address.trim());
      fd.append('city', editForm.city.trim());
      fd.append('description', editForm.description.trim());
      fd.append('numTables', String(Number(editForm.numTables)));
      fd.append('mapX', String(Number(editForm.mapX)));
      fd.append('mapY', String(Number(editForm.mapY)));
      fd.append('isOpen', String(Boolean(editForm.isOpen)));
      if (editCoverFile) fd.append('coverImage', editCoverFile);
      if (editLogoFile) fd.append('logo', editLogoFile);

      const res = await fetch(`${API}/api/restaurants/${editingRestaurant._id}`, {
        method: 'PATCH',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update restaurant');

      setEditingRestaurant(null);
      setEditCoverFile(null);
      setEditLogoFile(null);
      setManageMsg({ type: 'success', text: `Updated "${data.restaurant.name}" successfully.` });
      await Promise.all([fetchStats(), fetchRestaurants()]);
    } catch (err) {
      setManageMsg({ type: 'error', text: err.message });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdminDeleteMedia = async (kind) => {
    if (!editingRestaurant || editMediaBusy) return;
    setEditMediaBusy(true);
    try {
      const res = await fetch(`${API}/api/restaurants/${editingRestaurant._id}/${kind}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed to remove ${kind}.`);
      setEditingRestaurant((prev) => ({
        ...prev,
        ...data.restaurant,
        ownerId: prev?.ownerId,
      }));
      setManageMsg({ type: 'success', text: data.message || `Removed ${kind}.` });
      await fetchRestaurants(false);
    } catch (err) {
      setManageMsg({ type: 'error', text: err.message });
    } finally {
      setEditMediaBusy(false);
    }
  };

  const handleDeleteRestaurant = async (rest) => {
    setDeletingId(rest._id);
    setManageMsg({ type: '', text: '' });
    try {
      const res = await fetch(`${API}/api/restaurants/${rest._id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete restaurant');

      setConfirmDeleteRest(null);
      if (viewingRestaurant?._id === rest._id) setViewingRestaurant(null);
      setManageMsg({ type: 'success', text: data.message || `Deleted "${rest.name}".` });
      await Promise.all([fetchStats(), fetchRestaurants()]);
    } catch (err) {
      setConfirmDeleteRest(null);
      setManageMsg({ type: 'error', text: err.message });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Admin Dashboard</h1>
        <p className="text-gray-500 mt-1">Manage restaurants, users, and view platform metrics.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="glass-card p-6 rounded-2xl flex items-start gap-4">
          <div className="p-3 bg-blue-100 text-blue-600 rounded-xl"><Store size={24} /></div>
          <div><p className="text-sm font-medium text-gray-500">Total Restaurants</p><p className="text-3xl font-bold mt-1">{stats.totalRestaurants}</p></div>
        </div>
        <div className="glass-card p-6 rounded-2xl flex items-start gap-4">
          <div className="p-3 bg-green-100 text-green-600 rounded-xl"><CalendarCheck size={24} /></div>
          <div><p className="text-sm font-medium text-gray-500">Bookings Today</p><p className="text-3xl font-bold mt-1">{stats.bookingsToday}</p></div>
        </div>
        <div className="glass-card p-6 rounded-2xl flex items-start gap-4">
          <div className="p-3 bg-purple-100 text-purple-600 rounded-xl"><Users size={24} /></div>
          <div><p className="text-sm font-medium text-gray-500">Active Users</p><p className="text-3xl font-bold mt-1">{stats.activeUsers}</p></div>
        </div>
      </div>

      {/* ADD RESTAURANT SECTION */}
      <div className="glass-card p-6 rounded-2xl mt-8">
        <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
          <PlusCircle className="text-primary" /> Add New Restaurant
        </h2>

        {success && <div className="bg-green-100 text-green-700 p-3 rounded-lg mb-4 text-sm font-medium">{success}</div>}
        {error && <div className="bg-red-100 text-red-700 p-3 rounded-lg mb-4 text-sm font-medium">{error}</div>}

        <form onSubmit={handleCreateRestaurant} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Restaurant Name *</label>
            <input required type="text" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="E.g. Joe's Pizza" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Owner Name *</label>
            <input required type="text" value={formData.ownerName} onChange={e => setFormData({ ...formData, ownerName: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="E.g. Joe Rossi" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Cuisine Type *</label>
            <input required type="text" value={formData.cuisineType} onChange={e => setFormData({ ...formData, cuisineType: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="E.g. Italian" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Owner Email (For Login) *</label>
            <input required type="email" value={formData.ownerEmail} onChange={e => setFormData({ ...formData, ownerEmail: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="owner@restaurant.com" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Initial Password *</label>
            <input required minLength={6} type="password" value={formData.ownerPassword} onChange={e => setFormData({ ...formData, ownerPassword: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="At least 6 characters" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Number of Tables *</label>
            <input required type="number" min="1" value={formData.numTables} onChange={e => setFormData({ ...formData, numTables: e.target.value })} className="w-full px-4 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Location / Address</label>
            <input type="text" value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="E.g. 42 Jubilee Hills" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">City</label>
            <input type="text" value={formData.city} onChange={e => setFormData({ ...formData, city: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="E.g. Hyderabad" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Map Position (X Coordinate)</label>
            <input required type="number" value={formData.mapX} onChange={e => setFormData({ ...formData, mapX: e.target.value })} className="w-full px-4 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Map Position (Y Coordinate)</label>
            <input required type="number" value={formData.mapY} onChange={e => setFormData({ ...formData, mapY: e.target.value })} className="w-full px-4 py-2 border rounded-xl" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-sm font-medium mb-1">Description</label>
            <textarea rows={2} value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} className="w-full px-4 py-2 border rounded-xl" placeholder="Short description of the restaurant..." />
          </div>
          <div>
            <ImageUpload
              key={`admin-create-cover-${createUploadKey}`}
              label="Restaurant Cover Photo (Optional)"
              variant="cover"
              selectedFile={createCoverFile}
              onSelectFile={(f) => setCreateCoverFile(f)}
              onClearSelected={() => setCreateCoverFile(null)}
              disabled={loading}
            />
          </div>
          <div>
            <ImageUpload
              key={`admin-create-logo-${createUploadKey}`}
              label="Restaurant Logo (Optional)"
              variant="logo"
              selectedFile={createLogoFile}
              onSelectFile={(f) => setCreateLogoFile(f)}
              onClearSelected={() => setCreateLogoFile(null)}
              disabled={loading}
            />
          </div>

          <div className="md:col-span-2 pt-2">
            <button disabled={loading} type="submit" className="bg-primary text-white font-bold py-3 px-6 rounded-xl hover:bg-primary-dark transition-colors disabled:opacity-50">
              {loading ? 'Creating...' : 'Create Restaurant & Tables'}
            </button>
          </div>
        </form>
      </div>

      {/* MANAGE RESTAURANTS SECTION */}
      <div className="glass-card p-6 rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Store className="text-primary" /> Manage Restaurants ({restaurants.length})
          </h2>
          <button
            type="button"
            onClick={fetchRestaurants}
            disabled={listLoading}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl border border-gray-200 bg-white hover:bg-gray-50 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={15} className={listLoading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {manageMsg.text && (
          <div className={`p-3 rounded-lg mb-4 text-sm font-medium ${manageMsg.type === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
            {manageMsg.text}
          </div>
        )}

        {listLoading ? (
          <p className="text-sm text-gray-500 py-8 text-center">Loading restaurants...</p>
        ) : restaurants.length === 0 ? (
          <p className="text-sm text-gray-500 py-8 text-center">No restaurants found. Create one above.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {restaurants.map((rest) => (
              <div key={rest._id} className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="relative h-28 rounded-xl overflow-hidden bg-gray-100 border border-gray-100 mb-2">
                    <img
                      src={getRestaurantCoverUrl(rest)}
                      alt={`${rest.name} cover`}
                      onError={(e) => {
                        if (!e.currentTarget.src.endsWith(DEFAULT_RESTAURANT_COVER)) {
                          e.currentTarget.src = DEFAULT_RESTAURANT_COVER;
                        }
                      }}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    {getRestaurantLogoUrl(rest) && (
                      <img
                        src={getRestaurantLogoUrl(rest)}
                        alt={`${rest.name} logo`}
                        className="absolute bottom-2 left-2 w-10 h-10 rounded-lg object-cover border-2 border-white shadow bg-white"
                        referrerPolicy="no-referrer"
                      />
                    )}
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold text-gray-900">{rest.name}</h3>
                      <p className="text-xs font-semibold text-primary uppercase tracking-wide">{rest.cuisineType}</p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${rest.isOpen ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                      {rest.isOpen ? 'Open' : 'Closed'}
                    </span>
                  </div>

                  <div className="text-sm text-gray-600 space-y-1 pt-1">
                    <p className="flex items-center gap-2">
                      <User size={14} className="text-gray-400 shrink-0" />
                      <span>{rest.ownerId?.name || 'Owner'}</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Mail size={14} className="text-gray-400 shrink-0" />
                      <span className="truncate">{rest.ownerId?.email || rest.ownerEmail || 'N/A'}</span>
                    </p>
                    {(rest.address || rest.city) && (
                      <p className="flex items-center gap-2">
                        <MapPin size={14} className="text-gray-400 shrink-0" />
                        <span className="truncate">{[rest.address, rest.city].filter(Boolean).join(', ')}</span>
                      </p>
                    )}
                  </div>

                  {rest.description && (
                    <p className="text-xs text-gray-500 line-clamp-2 pt-1">{rest.description}</p>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2 text-xs font-semibold text-gray-600">
                    <span className="bg-blue-50 text-blue-700 px-2.5 py-1 rounded-lg">
                      {rest.tableCount ?? rest.capacity ?? 0} Tables
                    </span>
                    <span className="bg-orange-50 text-orange-700 px-2.5 py-1 rounded-lg">
                      {rest.activeBookingsCount || 0} Active Bookings
                    </span>
                    <span className="bg-gray-100 text-gray-600 px-2.5 py-1 rounded-lg">
                      Map ({rest.mapX}, {rest.mapY})
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => setViewingRestaurant(rest)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
                  >
                    <Eye size={14} /> View
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(rest)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
                  >
                    <Edit3 size={14} /> Edit
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === rest._id}
                    onClick={() => setConfirmDeleteRest(rest)}
                    className="ml-auto flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50"
                  >
                    <Trash2 size={14} /> {deletingId === rest._id ? 'Deleting...' : 'Delete'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* VIEW DETAILS MODAL */}
      {viewingRestaurant && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-xl font-bold">{viewingRestaurant.name}</h3>
                <p className="text-sm text-primary font-semibold">{viewingRestaurant.cuisineType}</p>
              </div>
              <button type="button" onClick={() => setViewingRestaurant(null)} className="text-gray-400 hover:text-gray-700">
                <X size={20} />
              </button>
            </div>
            <div className="text-sm text-gray-700 space-y-2 border-t border-b py-4">
              <p><strong>Owner Name:</strong> {viewingRestaurant.ownerId?.name || 'N/A'}</p>
              <p><strong>Owner Email:</strong> {viewingRestaurant.ownerId?.email || viewingRestaurant.ownerEmail || 'N/A'}</p>
              <p><strong>Address:</strong> {viewingRestaurant.address || 'Not set'}</p>
              <p><strong>City:</strong> {viewingRestaurant.city || 'Not set'}</p>
              <p><strong>Description:</strong> {viewingRestaurant.description || 'No description provided'}</p>
              <p><strong>Tables:</strong> {viewingRestaurant.tableCount ?? viewingRestaurant.capacity ?? 0}</p>
              <p><strong>Active Bookings:</strong> {viewingRestaurant.activeBookingsCount || 0} (Total: {viewingRestaurant.totalBookingsCount || 0})</p>
              <p><strong>Map Coordinates:</strong> ({viewingRestaurant.mapX}, {viewingRestaurant.mapY})</p>
              <p><strong>Status:</strong> {viewingRestaurant.isOpen ? 'Open' : 'Closed'} • Wait time: {viewingRestaurant.currentWaitTime || 0} mins</p>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setViewingRestaurant(null)} className="px-4 py-2 rounded-xl bg-gray-100 font-bold text-sm hover:bg-gray-200">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {editingRestaurant && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-xl rounded-2xl p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between">
              <h3 className="text-xl font-bold">Edit {editingRestaurant.name}</h3>
              <button type="button" onClick={() => setEditingRestaurant(null)} className="text-gray-400 hover:text-gray-700">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Restaurant Name *</label>
                <input required type="text" value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Owner Name *</label>
                <input required type="text" value={editForm.ownerName} onChange={e => setEditForm({ ...editForm, ownerName: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Cuisine Type *</label>
                <input required type="text" value={editForm.cuisineType} onChange={e => setEditForm({ ...editForm, cuisineType: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Number of Tables *</label>
                <input required type="number" min="1" value={editForm.numTables} onChange={e => setEditForm({ ...editForm, numTables: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Address</label>
                <input type="text" value={editForm.address} onChange={e => setEditForm({ ...editForm, address: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">City</label>
                <input type="text" value={editForm.city} onChange={e => setEditForm({ ...editForm, city: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Map X</label>
                <input required type="number" value={editForm.mapX} onChange={e => setEditForm({ ...editForm, mapX: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Map Y</label>
                <input required type="number" value={editForm.mapY} onChange={e => setEditForm({ ...editForm, mapY: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description</label>
                <textarea rows={2} value={editForm.description} onChange={e => setEditForm({ ...editForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div className="md:col-span-2 space-y-3 pt-1">
                <ImageUpload
                  key={`admin-edit-cover-${editingRestaurant._id}-${editMediaKey}`}
                  label="Cover Photo"
                  variant="cover"
                  currentUrl={resolveImageUrl(editingRestaurant.coverImage?.url || editingRestaurant.imageUrl || '')}
                  selectedFile={editCoverFile}
                  onSelectFile={(f) => setEditCoverFile(f)}
                  onClearSelected={() => setEditCoverFile(null)}
                  onDeleteExisting={() => handleAdminDeleteMedia('cover')}
                  loading={savingEdit || editMediaBusy}
                />
                <ImageUpload
                  key={`admin-edit-logo-${editingRestaurant._id}-${editMediaKey}`}
                  label="Restaurant Logo"
                  variant="logo"
                  currentUrl={resolveImageUrl(editingRestaurant.logo?.url || '')}
                  selectedFile={editLogoFile}
                  onSelectFile={(f) => setEditLogoFile(f)}
                  onClearSelected={() => setEditLogoFile(null)}
                  onDeleteExisting={() => handleAdminDeleteMedia('logo')}
                  loading={savingEdit || editMediaBusy}
                />
              </div>
              <div className="md:col-span-2 flex items-center gap-2">
                <input id="editIsOpen" type="checkbox" checked={editForm.isOpen} onChange={e => setEditForm({ ...editForm, isOpen: e.target.checked })} className="w-4 h-4 accent-primary" />
                <label htmlFor="editIsOpen" className="text-sm font-medium">Restaurant is Open</label>
              </div>
              <div className="md:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingRestaurant(null)} className="px-4 py-2 rounded-xl bg-gray-100 font-bold text-sm hover:bg-gray-200">
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="px-5 py-2 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-dark disabled:opacity-50">
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {confirmDeleteRest && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-6 shadow-xl space-y-4">
            <h3 className="text-xl font-bold text-gray-900">Delete Restaurant?</h3>
            <p className="text-sm text-gray-600">
              Are you sure you want to delete <strong>{confirmDeleteRest.name}</strong>? This removes its tables, menu items, and dedicated owner login account. Restaurants with active bookings cannot be deleted.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setConfirmDeleteRest(null)} className="px-4 py-2 rounded-xl bg-gray-100 font-bold text-sm hover:bg-gray-200">
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteRest._id}
                onClick={() => handleDeleteRestaurant(confirmDeleteRest)}
                className="px-5 py-2 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50"
              >
                {deletingId === confirmDeleteRest._id ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
