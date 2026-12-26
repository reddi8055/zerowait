import { useState, useEffect, useRef, useCallback } from 'react';
import {
  ChefHat, Clock, PlusCircle, Utensils, Settings,
  Camera, Phone, MapPin, Save, Lock, Eye, EyeOff, CheckCircle,
  ToggleLeft, ToggleRight, Trash2, Star, Grid, MessageCircle,
  Send, Mail, AlertCircle, CalendarCheck,
  CreditCard, RefreshCw, Sparkles, Edit3, X, Store
} from 'lucide-react';
import { MenuItemCard } from '@/components/ui/menu-item-card';
import ImageUpload from '@/components/ui/ImageUpload';
import {
  DEFAULT_RESTAURANT_COVER,
  getDefaultFoodImage,
  getMenuItemImageUrl,
  getRestaurantCoverUrl,
  getRestaurantLogoUrl,
  resolveImageUrl,
} from '@/lib/utils';
import { API } from '@/lib/api';

const formatTimeShort = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatDateTimeShort = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString()} • ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

const formatElapsed = (value, nowMs) => {
  if (!value) return '';
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return '';
  const mins = Math.max(0, Math.round((nowMs - ts) / 60000));
  return mins === 0 ? 'Just now' : `${mins}m ago`;
};

const formatPrepCountdown = (booking, nowMs) => {
  const prepMs = booking.recommendedPrepStartAt ? new Date(booking.recommendedPrepStartAt).getTime() : null;
  const resMs = (booking.reservationStart || booking.bookingTime)
    ? new Date(booking.reservationStart || booking.bookingTime).getTime()
    : null;
  const parts = [];
  if (prepMs && !Number.isNaN(prepMs)) {
    const prepDiff = Math.round((prepMs - nowMs) / 60000);
    if (prepDiff <= 0) {
      parts.push(`Prep due ${Math.abs(prepDiff) === 0 ? 'now' : `${Math.abs(prepDiff)}m ago`}`);
    } else {
      parts.push(`Prep in ${prepDiff}m`);
    }
  }
  if (resMs && !Number.isNaN(resMs)) {
    const resDiff = Math.round((resMs - nowMs) / 60000);
    if (resDiff <= 0) {
      parts.push(`Arrival ${Math.abs(resDiff) === 0 ? 'now' : `${Math.abs(resDiff)}m past`}`);
    } else {
      parts.push(`Guest arrival in ${resDiff}m`);
    }
  }
  return parts.join(' • ');
};

const TABLE_STATUS_META = {
  available: { label: 'AVAILABLE', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  reserved: { label: 'RESERVED', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  occupied: { label: 'OCCUPIED', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  cleaning: { label: 'CLEANING', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  unavailable: { label: 'UNAVAILABLE', cls: 'bg-red-50 text-red-700 border-red-200' },
};

export default function RestaurantDashboard() {
  const [restaurant, setRestaurant] = useState(null);
  const [menuItems, setMenuItems] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [kitchenQueue, setKitchenQueue] = useState([]);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [statusError, setStatusError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [busyBookingId, setBusyBookingId] = useState(null);
  const [tableBusyId, setTableBusyId] = useState(null);
  const [tableQrModal, setTableQrModal] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const pollInFlightRef = useRef(false);

  // Menu state
  const [newItem, setNewItem] = useState({
    name: '',
    description: '',
    category: 'main',
    price: '',
    originalPrice: '',
    prepTime: 20,
    isVegetarian: true,
    quantity: '1 Portion',
    isAvailable: true,
  });
  const [newItemImageFile, setNewItemImageFile] = useState(null);
  const [menuUploadKey, setMenuUploadKey] = useState(0);
  const [isAdding, setIsAdding] = useState(false);
  const [menuMsg, setMenuMsg] = useState('');
  const [menuError, setMenuError] = useState('');

  // Edit Menu Item modal state
  const [editingDish, setEditingDish] = useState(null);
  const [editDishForm, setEditDishForm] = useState({});
  const [editDishFile, setEditDishFile] = useState(null);
  const [editDishKey, setEditDishKey] = useState(0);
  const [savingDish, setSavingDish] = useState(false);
  const [editDishError, setEditDishError] = useState('');

  // Profile & Appearance state
  const [profile, setProfile] = useState({
    name: '', cuisineType: '', address: '', phone: '', openingHours: '', description: ''
  });
  const [profileMsg, setProfileMsg] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [coverFile, setCoverFile] = useState(null);
  const [coverKey, setCoverKey] = useState(0);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState('');
  const [coverMsg, setCoverMsg] = useState('');

  const [logoFile, setLogoFile] = useState(null);
  const [logoKey, setLogoKey] = useState(0);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState('');
  const [logoMsg, setLogoMsg] = useState('');

  // Password state
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [pwMsg, setPwMsg] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  // WhatsApp state
  const [waStatus, setWaStatus] = useState('disconnected');
  const [waQr, setWaQr] = useState(null);
  const [quickMsg, setQuickMsg] = useState('');
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [msgResult, setMsgResult] = useState('');
  const [qrSendViaEmail, setQrSendViaEmail] = useState(true);
  const [qrSendViaWa, setQrSendViaWa] = useState(true);

  const fetchAll = useCallback(async ({ background = false } = {}) => {
    if (background && pollInFlightRef.current) return;
    if (background) pollInFlightRef.current = true;
    try {
      const [restRes, menuRes, bookingsRes, tablesRes, kitchenRes] = await Promise.all([
        fetch(`${API}/api/restaurants/mine`, { credentials: 'include' }),
        fetch(`${API}/api/menu`, { credentials: 'include' }),
        fetch(`${API}/api/bookings/restaurant`, { credentials: 'include' }),
        fetch(`${API}/api/restaurants/mine/tables`, { credentials: 'include' }),
        fetch(`${API}/api/restaurant/kitchen-queue`, { credentials: 'include' })
      ]);
      if (restRes.ok) {
        const r = await restRes.json();
        setRestaurant(r);
        if (!background) {
          setProfile({
            name: r.name || '',
            cuisineType: r.cuisineType || '',
            address: r.address || '',
            phone: r.phone || '',
            openingHours: r.openingHours || '',
            description: r.description || '',
          });
        }
      }
      if (menuRes.ok) {
        const m = await menuRes.json();
        setMenuItems(m.menuItems || []);
      }
      if (bookingsRes.ok) {
        const b = await bookingsRes.json();
        setBookings(Array.isArray(b) ? b : []);
      }
      if (tablesRes.ok) {
        const t = await tablesRes.json();
        setTables(Array.isArray(t) ? t : []);
      }
      if (kitchenRes.ok) {
        const k = await kitchenRes.json();
        setKitchenQueue(Array.isArray(k) ? k : []);
      }
      setNowMs(Date.now());
      setRefreshError('');
    } catch (err) {
      if (background) {
        setRefreshError('Background live sync paused — retrying automatically.');
      } else {
        console.error(err);
      }
    } finally {
      if (background) pollInFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await fetchAll();
      if (!active) return;
    })();
    return () => { active = false; };
  }, [fetchAll]);

  // Lightweight live dashboard & table status polling (12s)
  useEffect(() => {
    const id = setInterval(() => {
      fetchAll({ background: true });
    }, 12000);
    return () => clearInterval(id);
  }, [fetchAll]);

  // Poll WhatsApp status — fast (3s) while waiting for QR/auth, slower (15s) once ready
  useEffect(() => {
    const poll = async () => {
      try {
        const res = await fetch(`${API}/api/whatsapp/status`, { credentials: 'include' });
        if (res.status === 403) {
          setWaStatus('admin-managed');
          setWaQr(null);
          return;
        }
        if (res.ok) { const d = await res.json(); setWaStatus(d.status); setWaQr(d.qrDataUrl); }
      } catch {
        // ignore transient poll failures
      }
    };
    const intervalMs = waStatus === 'ready' ? 15000 : waStatus === 'admin-managed' ? 60000 : 3000;
    const init = setTimeout(poll, 500);
    const id = setInterval(poll, intervalMs);
    return () => {
      clearTimeout(init);
      clearInterval(id);
    };
  }, [waStatus]);

  const handleRestartWhatsApp = async () => {
    try {
      setWaStatus('disconnected');
      setWaQr(null);
      await fetch(`${API}/api/whatsapp/restart`, { method: 'POST', credentials: 'include' });
    } catch {
      // ignore restart network failure
    }
  };

  const updateBookingStatus = async (id, status) => {
    if (busyBookingId) return;
    setBusyBookingId(id);
    setStatusError('');
    setStatusMsg('');
    try {
      const res = await fetch(`${API}/api/restaurant/orders/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        setStatusMsg(`Order updated to ${status}.`);
        await fetchAll();
      } else {
        const data = await res.json().catch(() => ({}));
        setStatusError(data.error || 'Failed to update order status.');
      }
    } catch (err) {
      console.error(err);
      setStatusError('Network error while updating status.');
    } finally {
      setBusyBookingId(null);
    }
  };

  const confirmCounterPayment = async (id, completeReservation = false) => {
    if (busyBookingId) return;
    setBusyBookingId(id);
    setStatusError('');
    setStatusMsg('');
    try {
      const res = await fetch(`${API}/api/restaurant/orders/${id}/payment`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ completeReservation }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatusMsg(data.message || 'Counter payment recorded.');
        await fetchAll();
      } else {
        setStatusError(data.error || 'Could not confirm counter payment.');
      }
    } catch {
      setStatusError('Network error while confirming counter payment.');
    } finally {
      setBusyBookingId(null);
    }
  };

  const updateTableOperationalStatus = async (tableId, operationalStatus) => {
    if (tableBusyId) return;
    setTableBusyId(tableId);
    setStatusError('');
    setStatusMsg('');
    try {
      const res = await fetch(`${API}/api/restaurants/mine/tables/${tableId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ operationalStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatusMsg(data.message || `Table status updated to ${operationalStatus}.`);
        await fetchAll();
      } else {
        setStatusError(data.error || 'Failed to update table status.');
      }
    } catch {
      setStatusError('Network error while updating table status.');
    } finally {
      setTableBusyId(null);
    }
  };

  const toggleOpen = async () => {
    // Read the latest value directly to avoid stale closures
    const currentIsOpen = restaurant?.isOpen ?? false;
    const res = await fetch(`${API}/api/restaurants/mine`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ isOpen: !currentIsOpen })
    });
    if (res.ok) {
      const updated = await res.json();
      setRestaurant(updated);
    }
  };

  const updateWaitTime = async (delta) => {
    const newTime = Math.max(0, (restaurant.currentWaitTime || 0) + delta);
    const res = await fetch(`${API}/api/restaurants/mine`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ currentWaitTime: newTime })
    });
    if (res.ok) setRestaurant(await res.json());
  };

  const updateCapacity = async (delta) => {
    const newCapacity = Math.max(0, (restaurant.capacity || 0) + delta);
    const res = await fetch(`${API}/api/restaurants/mine`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ capacity: newCapacity })
    });
    if (res.ok) setRestaurant(await res.json());
  };

  const updateIndividualTable = async (tableId, delta) => {
    const table = tables.find(t => t._id === tableId);
    if (!table) return;
    const newSeats = Math.max(1, table.seats + delta);
    
    // Optimistic update
    setTables(prev => prev.map(t => t._id === tableId ? { ...t, seats: newSeats } : t));
    
    try {
      await fetch(`${API}/api/restaurants/mine/tables/${tableId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ seats: newSeats })
      });
    } catch (err) {
      console.error(err);
      fetchAll(); // Revert on failure
    }
  };

  const updateSeatsPerTable = async (delta) => {
    const newSeats = Math.max(1, (restaurant.seatsPerTable || 4) + delta);
    const res = await fetch(`${API}/api/restaurants/mine`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ seatsPerTable: newSeats })
    });
    if (res.ok) setRestaurant(await res.json());
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    if (isAdding) return;
    setIsAdding(true);
    setMenuMsg('');
    setMenuError('');
    try {
      const fd = new FormData();
      fd.append('name', newItem.name.trim());
      fd.append('description', (newItem.description || '').trim());
      fd.append('category', newItem.category);
      fd.append('price', String(parseFloat(newItem.price)));
      fd.append(
        'originalPrice',
        String(newItem.originalPrice ? parseFloat(newItem.originalPrice) : parseFloat(newItem.price))
      );
      const prep = parseInt(newItem.prepTime, 10) || 20;
      fd.append('prepTime', String(prep));
      fd.append('preparationTimeMinutes', String(prep));
      fd.append('isVegetarian', String(Boolean(newItem.isVegetarian)));
      fd.append('quantity', newItem.quantity || '1 Portion');
      fd.append('isAvailable', String(newItem.isAvailable !== false));
      if (newItemImageFile) {
        fd.append('image', newItemImageFile);
      }

      const res = await fetch(`${API}/api/menu`, {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNewItem({
          name: '',
          description: '',
          category: 'main',
          price: '',
          originalPrice: '',
          prepTime: 20,
          isVegetarian: true,
          quantity: '1 Portion',
          isAvailable: true,
        });
        setNewItemImageFile(null);
        setMenuUploadKey((k) => k + 1);
        setMenuMsg('✅ Dish added to menu!');
        fetchAll();
        setTimeout(() => setMenuMsg(''), 3000);
      } else {
        setMenuError(data.error || 'Could not add menu item.');
      }
    } catch {
      setMenuError('Network error while adding menu item.');
    } finally {
      setIsAdding(false);
    }
  };

  const openEditDishModal = (item) => {
    setEditDishError('');
    setEditDishFile(null);
    setEditDishKey((k) => k + 1);
    setEditingDish(item);
    setEditDishForm({
      name: item.name || '',
      description: item.description || '',
      category: item.category || 'main',
      price: item.price ?? '',
      originalPrice: item.originalPrice ?? '',
      prepTime: item.prepTime || 20,
      isVegetarian: item.isVegetarian !== undefined ? item.isVegetarian : true,
      quantity: item.quantity || '1 Portion',
      isAvailable: item.isAvailable !== undefined ? item.isAvailable : true,
    });
  };

  const handleSaveDishEdit = async (e) => {
    e.preventDefault();
    if (!editingDish || savingDish) return;
    setSavingDish(true);
    setEditDishError('');
    try {
      const fd = new FormData();
      fd.append('name', String(editDishForm.name || '').trim());
      fd.append('description', String(editDishForm.description || '').trim());
      fd.append('category', editDishForm.category);
      fd.append('price', String(parseFloat(editDishForm.price)));
      fd.append(
        'originalPrice',
        String(editDishForm.originalPrice ? parseFloat(editDishForm.originalPrice) : parseFloat(editDishForm.price))
      );
      const prep = parseInt(editDishForm.prepTime, 10) || 20;
      fd.append('prepTime', String(prep));
      fd.append('preparationTimeMinutes', String(prep));
      fd.append('isVegetarian', String(Boolean(editDishForm.isVegetarian)));
      fd.append('isAvailable', String(Boolean(editDishForm.isAvailable)));
      fd.append('quantity', editDishForm.quantity || '1 Portion');
      if (editDishFile) {
        fd.append('image', editDishFile);
      }

      const res = await fetch(`${API}/api/menu/${editingDish._id}`, {
        method: 'PATCH',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditDishError(data.error || 'Could not update dish.');
        return;
      }
      setEditingDish(null);
      setEditDishFile(null);
      setMenuMsg(`✅ Updated "${data.menuItem?.name || 'dish'}".`);
      await fetchAll();
      setTimeout(() => setMenuMsg(''), 3000);
    } catch {
      setEditDishError('Network error while updating dish.');
    } finally {
      setSavingDish(false);
    }
  };

  const handleDeleteDishImage = async () => {
    if (!editingDish || savingDish) return;
    setSavingDish(true);
    setEditDishError('');
    try {
      const res = await fetch(`${API}/api/menu/${editingDish._id}/image`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditDishError(data.error || 'Could not delete dish photo.');
        return;
      }
      setEditingDish(data.menuItem);
      await fetchAll();
    } catch {
      setEditDishError('Network error while deleting dish photo.');
    } finally {
      setSavingDish(false);
    }
  };

  const handleDeleteItem = async (id) => {
    await fetch(`${API}/api/menu/${id}`, { method: 'DELETE', credentials: 'include' });
    fetchAll();
  };

  const parseOpeningHours = (str) => {
    const match = (str || '').match(/([a-zA-Z]+)\s*-\s*([a-zA-Z]+)\s*(.*)\s*-\s*(.*)/);
    if (match) {
      return { startDay: match[1].trim().toUpperCase(), endDay: match[2].trim().toUpperCase(), startTime: match[3].trim(), endTime: match[4].trim() };
    }
    return { startDay: 'MON', endDay: 'SUN', startTime: '10:00 AM', endTime: '11:00 PM' };
  };

  const handleOpeningHoursChange = (field, value) => {
    const current = parseOpeningHours(profile.openingHours);
    current[field] = value;
    setProfile({ ...profile, openingHours: `${current.startDay} - ${current.endDay} ${current.startTime} - ${current.endTime}` });
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg('');
    try {
      const res = await fetch(`${API}/api/restaurants/mine`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(profile)
      });
      const data = await res.json();
      if (res.ok) {
        setRestaurant(data);
        setProfileMsg('✅ Profile saved successfully!');
      } else {
        setProfileMsg(`❌ ${data.error}`);
      }
    } catch {
      setProfileMsg('❌ Failed to save');
    } finally {
      setSavingProfile(false);
      setTimeout(() => setProfileMsg(''), 4000);
    }
  };

  const handleUploadCover = async () => {
    if (!coverFile || coverBusy) return;
    setCoverBusy(true);
    setCoverError('');
    setCoverMsg('');
    try {
      const fd = new FormData();
      fd.append('image', coverFile);
      const res = await fetch(`${API}/api/restaurants/mine/cover`, {
        method: 'PATCH',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCoverError(data.error || 'Could not upload cover image.');
        return;
      }
      setRestaurant(data.restaurant);
      setCoverFile(null);
      setCoverKey((k) => k + 1);
      setCoverMsg('✅ Cover image updated!');
      setTimeout(() => setCoverMsg(''), 3500);
    } catch {
      setCoverError('Network error while uploading cover image.');
    } finally {
      setCoverBusy(false);
    }
  };

  const handleDeleteCover = async () => {
    if (coverBusy) return;
    setCoverBusy(true);
    setCoverError('');
    setCoverMsg('');
    try {
      const res = await fetch(`${API}/api/restaurants/mine/cover`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCoverError(data.error || 'Could not remove cover image.');
        return;
      }
      setRestaurant(data.restaurant);
      setCoverFile(null);
      setCoverKey((k) => k + 1);
      setCoverMsg('✅ Cover photo removed. Default cover active.');
      setTimeout(() => setCoverMsg(''), 3500);
    } catch {
      setCoverError('Network error while removing cover photo.');
    } finally {
      setCoverBusy(false);
    }
  };

  const handleUploadLogo = async () => {
    if (!logoFile || logoBusy) return;
    setLogoBusy(true);
    setLogoError('');
    setLogoMsg('');
    try {
      const fd = new FormData();
      fd.append('image', logoFile);
      const res = await fetch(`${API}/api/restaurants/mine/logo`, {
        method: 'PATCH',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLogoError(data.error || 'Could not upload logo.');
        return;
      }
      setRestaurant(data.restaurant);
      setLogoFile(null);
      setLogoKey((k) => k + 1);
      setLogoMsg('✅ Restaurant logo updated!');
      setTimeout(() => setLogoMsg(''), 3500);
    } catch {
      setLogoError('Network error while uploading logo.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleDeleteLogo = async () => {
    if (logoBusy) return;
    setLogoBusy(true);
    setLogoError('');
    setLogoMsg('');
    try {
      const res = await fetch(`${API}/api/restaurants/mine/logo`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLogoError(data.error || 'Could not remove logo.');
        return;
      }
      setRestaurant(data.restaurant);
      setLogoFile(null);
      setLogoKey((k) => k + 1);
      setLogoMsg('✅ Restaurant logo removed.');
      setTimeout(() => setLogoMsg(''), 3500);
    } catch {
      setLogoError('Network error while removing logo.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwMsg('');
    if (pwForm.newPassword !== pwForm.confirm) {
      return setPwMsg('❌ New passwords do not match');
    }
    setSavingPw(true);
    try {
      const res = await fetch(`${API}/api/restaurants/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword })
      });
      const data = await res.json();
      if (res.ok) {
        setPwMsg('✅ Password changed successfully!');
        setPwForm({ currentPassword: '', newPassword: '', confirm: '' });
      } else {
        setPwMsg(`❌ ${data.error}`);
      }
    } catch {
      setPwMsg('❌ Failed to change password');
    } finally {
      setSavingPw(false);
      setTimeout(() => setPwMsg(''), 4000);
    }
  };

  if (loading) return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <div className="text-center space-y-4">
        <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto"></div>
        <p className="font-semibold text-gray-500">Loading your dashboard...</p>
      </div>
    </div>
  );

  const handleSendQuickReply = async () => {
    if (!selectedBooking || !quickMsg.trim()) return;
    setSendingMsg(true);
    setMsgResult('');
    try {
      const res = await fetch(`${API}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bookingId: selectedBooking._id,
          message: quickMsg,
          sendViaEmail: qrSendViaEmail,
          sendViaWhatsApp: qrSendViaWa,
          restaurantName: restaurant?.name || 'Restaurant',
        })
      });
      if (res.ok) {
        const data = await res.json();
        const whatsappStatus = data.results?.whatsapp;
        const emailStatus = data.results?.email;
        const delivered = whatsappStatus === 'sent' || emailStatus === 'sent';
        setMsgResult(delivered ? '✅ Message sent!' : '⚠️ Message not delivered; it was skipped or unavailable.');
        setQuickMsg('');
        setTimeout(() => setMsgResult(''), 3000);
      } else {
        setMsgResult('❌ Failed to send');
      }
    } catch {
      setMsgResult('❌ Network error');
    }
    setSendingMsg(false);
  };

  const toggleNotifyPref = async (field) => {
    const newVal = !restaurant[field];
    const res = await fetch(`${API}/api/restaurants/mine`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ [field]: newVal })
    });
    if (res.ok) setRestaurant(await res.json());
  };

  const tabs = [
    { id: 'dashboard', label: 'Kitchen & Overview', icon: ChefHat },
    { id: 'reservations', label: 'Reservations & Payments', icon: CalendarCheck },
    { id: 'tables', label: 'Tables', icon: Grid },
    { id: 'menu', label: 'Menu', icon: Utensils },
    { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, badge: waStatus },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  // Single source of truth partitioning across Kitchen Display categories
  const dueForPrepOrders = kitchenQueue.filter(
    (b) => b.kitchenCategory === 'due_for_preparation' || (b.kitchenStatus === 'scheduled' && b.isDueForPreparation)
  );
  const upcomingKitchenOrders = kitchenQueue.filter(
    (b) => b.kitchenCategory === 'upcoming' || (b.kitchenStatus === 'scheduled' && !b.isDueForPreparation)
  );
  const preparingOrders = kitchenQueue.filter(
    (b) => b.status === 'preparing' || b.kitchenStatus === 'preparing'
  );
  const readyOrders = kitchenQueue.filter(
    (b) => b.status === 'ready' || b.kitchenStatus === 'ready'
  );
  const servedOrders = bookings.filter(
    (b) => (b.status === 'served' || b.kitchenStatus === 'served') && b.status !== 'completed'
  );
  const completedOrders = bookings.filter((b) => b.status === 'completed');
  const cancelledOrders = bookings.filter((b) => b.status === 'cancelled');
  const awaitingArrivalOrders = bookings.filter(
    (b) => b.status === 'confirmed'
      && b.checkInStatus !== 'checked_in'
      && Array.isArray(b.items)
      && b.items.length > 0
  );

  return (
    <div className="space-y-6 pb-16">

      {/* ── WELCOME BANNER ── */}
      <div className="relative rounded-3xl overflow-hidden" style={{ minHeight: '200px' }}>
        <img
          src={getRestaurantCoverUrl(restaurant)}
          alt={restaurant?.name || 'Restaurant cover'}
          onError={(e) => {
            if (!e.currentTarget.src.endsWith(DEFAULT_RESTAURANT_COVER)) {
              e.currentTarget.src = DEFAULT_RESTAURANT_COVER;
            }
          }}
          className="absolute inset-0 w-full h-full object-cover"
          referrerPolicy="no-referrer"
        />
        <div className="absolute inset-0 bg-black/50 backdrop-blur-[1px]" />
        <div className="relative z-10 p-8 flex flex-wrap items-end justify-between gap-4 h-full" style={{ minHeight: '200px' }}>
          <div className="flex items-center gap-4">
            {getRestaurantLogoUrl(restaurant) ? (
              <img
                src={getRestaurantLogoUrl(restaurant)}
                alt={`${restaurant?.name || 'Restaurant'} logo`}
                className="w-16 h-16 md:w-20 md:h-20 rounded-2xl object-cover border-2 border-white shadow-lg bg-white shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-16 h-16 md:w-20 md:h-20 rounded-2xl bg-white/90 text-primary border-2 border-white shadow-lg flex items-center justify-center shrink-0">
                <Store size={30} />
              </div>
            )}
            <div>
              <p className="text-orange-200 text-sm font-semibold uppercase tracking-widest mb-1">Welcome back 👋</p>
              <h1 className="text-3xl md:text-5xl font-black text-white drop-shadow-lg">
                {restaurant?.name || 'Your Restaurant'}
              </h1>
              <p className="text-orange-100 mt-1 font-medium">
                {restaurant?.cuisineType} Cuisine
                {restaurant?.address && ` • ${restaurant.address}`}
              </p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/90 text-gray-800 hover:bg-white font-bold text-xs shadow transition-colors"
              >
                <Camera size={14} /> Appearance
              </button>
              <button
                onClick={toggleOpen}
                className={`flex items-center gap-2 px-5 py-2 rounded-full font-bold text-sm shadow-lg transition-all hover:scale-105 ${
                  restaurant?.isOpen
                    ? 'bg-green-400 text-green-900'
                    : 'bg-red-400 text-red-900'
                }`}
              >
                {restaurant?.isOpen ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                {restaurant?.isOpen ? 'OPEN' : 'CLOSED'}
              </button>
            </div>
            <div className="flex items-center gap-1 text-yellow-300 font-bold">
              <Star size={14} fill="currentColor" />
              <span className="text-sm">{restaurant?.rating?.toFixed(1) || '5.0'} Rating</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── TABS ── */}
      <div className="flex gap-2 p-1 bg-gray-100 rounded-2xl w-fit">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              fetchAll({ background: true });
            }}
            className={`relative flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm transition-all ${
              activeTab === tab.id
                ? 'bg-white shadow-md text-primary'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <tab.icon size={16} />
            {tab.label}
            {/* WhatsApp connection status badge on the tab */}
            {tab.badge !== undefined && (
              <span
                title={tab.badge === 'ready' ? 'WhatsApp Connected' : tab.badge === 'authenticated' ? 'WhatsApp Authenticating' : 'WhatsApp Disconnected'}
                className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                  tab.badge === 'ready'
                    ? 'bg-green-500 shadow-[0_0_6px_2px_rgba(34,197,94,0.5)]'
                    : tab.badge === 'authenticated'
                    ? 'bg-blue-500 shadow-[0_0_6px_2px_rgba(59,130,246,0.5)]'
                    : tab.badge === 'qr'
                    ? 'bg-yellow-500 shadow-[0_0_6px_2px_rgba(234,179,8,0.5)]'
                    : 'bg-gray-400'
                }`}
              />
            )}
          </button>
        ))}
      </div>

      {/* ── DASHBOARD TAB ── */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
            {/* Wait Time */}
            <div className="glass-card p-6 rounded-2xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-orange-100 rounded-xl"><Clock className="text-primary" size={22} /></div>
                <h2 className="text-xl font-bold">Live Wait Time</h2>
              </div>
              <p className="text-gray-500 text-sm mb-6">Update this so customers see accurate estimates.</p>
              <div className="flex items-center gap-6">
                <button
                  onClick={() => updateWaitTime(-5)}
                  className="w-12 h-12 rounded-2xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center font-bold text-xl transition-all hover:scale-105"
                >−</button>
                <div className="text-center">
                  <div className="text-5xl font-black text-primary">{restaurant?.currentWaitTime ?? 0}</div>
                  <div className="text-sm font-medium text-gray-400 mt-1">minutes</div>
                </div>
                <button
                  onClick={() => updateWaitTime(5)}
                  className="w-12 h-12 rounded-2xl bg-orange-50 hover:bg-orange-100 border border-orange-200 flex items-center justify-center font-bold text-xl text-primary transition-all hover:scale-105"
                >+</button>
              </div>
            </div>

            {/* Total Tables */}
            <div className="glass-card p-6 rounded-2xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-blue-100 rounded-xl"><Utensils className="text-blue-600" size={22} /></div>
                <h2 className="text-xl font-bold">Total Tables</h2>
              </div>
              <p className="text-gray-500 text-sm mb-6">Manage how many tables are available for booking.</p>
              <div className="flex items-center gap-6">
                <button
                  onClick={() => updateCapacity(-1)}
                  className="w-12 h-12 rounded-2xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center font-bold text-xl transition-all hover:scale-105"
                >−</button>
                <div className="text-center w-16">
                  <div className="text-5xl font-black text-blue-600">{restaurant?.capacity ?? 0}</div>
                  <div className="text-sm font-medium text-gray-400 mt-1">tables</div>
                </div>
                <button
                  onClick={() => updateCapacity(1)}
                  className="w-12 h-12 rounded-2xl bg-blue-50 hover:bg-blue-100 border border-blue-200 flex items-center justify-center font-bold text-xl text-blue-600 transition-all hover:scale-105"
                >+</button>
              </div>
            </div>

            {/* Seats per Table */}
            <div className="glass-card p-6 rounded-2xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-emerald-100 rounded-xl"><Utensils className="text-emerald-600" size={22} /></div>
                <h2 className="text-xl font-bold">Seats per Table</h2>
              </div>
              <p className="text-gray-500 text-sm mb-6">Manage how many chairs are at each table.</p>
              <div className="flex items-center gap-6">
                <button
                  onClick={() => updateSeatsPerTable(-1)}
                  className="w-12 h-12 rounded-2xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center font-bold text-xl transition-all hover:scale-105"
                >−</button>
                <div className="text-center w-16">
                  <div className="text-5xl font-black text-emerald-600">{restaurant?.seatsPerTable ?? 4}</div>
                  <div className="text-sm font-medium text-gray-400 mt-1">chairs</div>
                </div>
                <button
                  onClick={() => updateSeatsPerTable(1)}
                  className="w-12 h-12 rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 flex items-center justify-center font-bold text-xl text-emerald-600 transition-all hover:scale-105"
                >+</button>
              </div>
            </div>

            {/* Stats */}
            <div className="glass-card p-6 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold">Kitchen Summary</h2>
                <button
                  type="button"
                  onClick={() => fetchAll()}
                  className="text-xs font-bold text-gray-500 hover:text-primary inline-flex items-center gap-1"
                >
                  <RefreshCw size={13} /> Refresh
                </button>
              </div>
              {[
                { label: 'Due for Prep', value: dueForPrepOrders.length, color: 'text-orange-600' },
                { label: 'Upcoming Pre-Orders', value: upcomingKitchenOrders.length, color: 'text-blue-600' },
                { label: 'Preparing / Ready', value: preparingOrders.length + readyOrders.length, color: 'text-amber-600' },
                { label: 'Served & Completed', value: servedOrders.length + completedOrders.length, color: 'text-green-600' },
              ].map(stat => (
                <div key={stat.label} className="flex justify-between items-center p-2.5 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors">
                  <span className="font-medium text-sm text-gray-700">{stat.label}</span>
                  <span className={`font-black text-xl ${stat.color}`}>{stat.value}</span>
                </div>
              ))}
            </div>
          </div>

          {refreshError && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between">
              <span>{refreshError}</span>
              <button type="button" onClick={() => fetchAll()} className="underline font-bold">Retry</button>
            </div>
          )}

          {statusMsg && (
            <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-xl text-sm font-semibold">
              <CheckCircle size={18} className="shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {statusError && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-semibold">
              <AlertCircle size={18} className="shrink-0" />
              <span>{statusError}</span>
            </div>
          )}

          {/* ── KITCHEN DISPLAY SYSTEM (DUE FOR PREP, UPCOMING, PREPARING, READY, SERVED) ── */}
          <div className="glass-card p-6 rounded-2xl border-l-4 border-l-primary space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-2xl font-black flex items-center gap-2">
                  <ChefHat className="text-primary" size={24} /> Kitchen Display System (Advance Prep)
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Pre-orders enter only after customer table check-in. Awaiting-arrival bookings remain outside the active kitchen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('tables')}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-slate-900 text-white hover:bg-primary transition-colors"
              >
                <Grid size={14} /> Live Table Status
              </button>
            </div>

            {kitchenQueue.length === 0 && servedOrders.length === 0 && awaitingArrivalOrders.length === 0 ? (
              <div className="text-center py-10 text-gray-400 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
                <ChefHat size={40} className="mx-auto mb-3 opacity-30" />
                <p className="font-semibold">No active food preparation orders right now.</p>
                <p className="text-sm mt-1">Checked-in customer pre-orders will appear here after arrival.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Awaiting arrival is kept outside the active kitchen queue */}
                <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-slate-800 flex items-center gap-2 text-base">
                      <CalendarCheck className="text-slate-600" size={18} /> Awaiting Customer Arrival ({awaitingArrivalOrders.length})
                    </h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700">No kitchen release</span>
                  </div>
                  {awaitingArrivalOrders.length === 0 ? (
                    <p className="text-xs text-slate-500 italic py-4 text-center">No pre-orders are awaiting arrival.</p>
                  ) : awaitingArrivalOrders.map((booking) => (
                    <div key={booking._id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                      <h4 className="font-bold text-gray-900">
                        {booking.recipient?.name || booking.customerName || 'Guest'}
                      </h4>
                      <p className="text-xs text-slate-600 mt-1">
                        {booking.tableIds?.map((t) => t.tableName).join(', ') || 'Table TBD'} •
                        {' '}{formatDateTimeShort(booking.reservationStart || booking.bookingTime)}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500 mt-2">
                        Kitchen locked until successful table check-in.
                      </p>
                    </div>
                  ))}
                </div>

                {/* 1. DUE FOR PREPARATION */}
                <div className="space-y-3 bg-orange-50/60 border-2 border-orange-300 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-orange-900 flex items-center gap-2 text-base">
                      <Sparkles className="text-orange-600" size={18} /> Due for Preparation ({dueForPrepOrders.length})
                    </h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-orange-200 text-orange-900">Priority</span>
                  </div>
                  {dueForPrepOrders.length === 0 ? (
                    <p className="text-xs text-orange-700/70 italic py-4 text-center">No orders currently due for preparation.</p>
                  ) : dueForPrepOrders.map((booking) => (
                    <div key={booking._id} className="bg-white border border-orange-200 rounded-xl p-4 shadow-sm space-y-3">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <h4 className="font-bold text-gray-900">
                            {booking.recipient?.name || booking.customerName} <span className="text-xs text-gray-500 font-normal">({booking.numberOfPeople} Guests)</span>
                          </h4>
                          <p className="text-xs font-bold text-orange-700 mt-0.5">
                            {booking.tableIds?.map((t) => t.tableName).join(', ') || 'Table TBD'} • Arrival: {formatTimeShort(booking.reservationStart || booking.bookingTime)}
                          </p>
                          <p className="text-[11px] font-semibold text-red-600 mt-0.5">{formatPrepCountdown(booking, nowMs)}</p>
                        </div>
                        <div className="text-right text-xs">
                          <div className="font-black text-gray-900">₹{(booking.totalAmount || 0).toFixed(2)}</div>
                          <div className="text-orange-600 font-semibold">Paid ₹{(booking.advanceAmount || 0).toFixed(2)}</div>
                        </div>
                      </div>
                      <ul className="bg-gray-50 rounded-lg p-2.5 text-xs space-y-1">
                        {booking.items?.map((item, idx) => (
                          <li key={idx} className="font-medium text-gray-800">
                            <span className="font-bold text-gray-500 mr-1.5">{item.quantity}x</span>{item.name}
                          </li>
                        ))}
                      </ul>
                      {booking.specialInstructions && (
                        <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg font-medium">
                          Note: {booking.specialInstructions}
                        </p>
                      )}
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyBookingId === booking._id}
                          onClick={() => updateBookingStatus(booking._id, 'preparing')}
                          className="flex-1 text-xs font-bold px-3 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 transition-colors disabled:opacity-50"
                        >
                          Start Preparing
                        </button>
                        <button
                          type="button"
                          disabled={busyBookingId === booking._id}
                          onClick={() => updateBookingStatus(booking._id, 'cancelled')}
                          className="text-xs font-bold px-3 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* 2. UPCOMING */}
                <div className="space-y-3 bg-blue-50/40 border border-blue-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-blue-900 flex items-center gap-2 text-base">
                      <Clock className="text-blue-600" size={18} /> Upcoming ({upcomingKitchenOrders.length})
                    </h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800">Scheduled</span>
                  </div>
                  {upcomingKitchenOrders.length === 0 ? (
                    <p className="text-xs text-blue-700/70 italic py-4 text-center">No later scheduled pre-orders yet.</p>
                  ) : upcomingKitchenOrders.map((booking) => (
                    <div key={booking._id} className="bg-white border border-blue-100 rounded-xl p-4 shadow-sm space-y-3">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <h4 className="font-bold text-gray-900">
                            {booking.recipient?.name || booking.customerName} <span className="text-xs text-gray-500 font-normal">({booking.numberOfPeople} Guests)</span>
                          </h4>
                          <p className="text-xs font-semibold text-gray-700 mt-0.5">
                            {booking.tableIds?.map((t) => t.tableName).join(', ') || 'Table TBD'} • {formatDateTimeShort(booking.reservationStart || booking.bookingTime)}
                          </p>
                          <p className="text-[11px] text-blue-700 font-semibold mt-0.5">
                            Rec. Prep Start: {formatTimeShort(booking.recommendedPrepStartAt)} • {formatPrepCountdown(booking, nowMs)}
                          </p>
                        </div>
                        <span className="text-xs font-black text-gray-800">₹{(booking.totalAmount || 0).toFixed(2)}</span>
                      </div>
                      <ul className="bg-gray-50 rounded-lg p-2.5 text-xs space-y-1">
                        {booking.items?.map((item, idx) => (
                          <li key={idx} className="font-medium text-gray-800">
                            <span className="font-bold text-gray-500 mr-1.5">{item.quantity}x</span>{item.name}
                          </li>
                        ))}
                      </ul>
                      {booking.specialInstructions && (
                        <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg font-medium">
                          Note: {booking.specialInstructions}
                        </p>
                      )}
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyBookingId === booking._id}
                          onClick={() => updateBookingStatus(booking._id, 'preparing')}
                          className="flex-1 text-xs font-bold px-3 py-2 bg-yellow-100 text-yellow-800 rounded-lg hover:bg-yellow-200 transition-colors disabled:opacity-50"
                        >
                          Start Preparing Early
                        </button>
                        <button
                          type="button"
                          disabled={busyBookingId === booking._id}
                          onClick={() => updateBookingStatus(booking._id, 'cancelled')}
                          className="text-xs font-bold px-3 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* 3. PREPARING */}
                <div className="space-y-3 bg-yellow-50/40 border border-yellow-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-yellow-900 flex items-center gap-2 text-base">
                      <ChefHat className="text-yellow-600" size={18} /> Preparing ({preparingOrders.length})
                    </h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-yellow-100 text-yellow-800">Cooking</span>
                  </div>
                  {preparingOrders.length === 0 ? (
                    <p className="text-xs text-yellow-700/70 italic py-4 text-center">No orders currently being cooked.</p>
                  ) : preparingOrders.map((booking) => (
                    <div key={booking._id} className="bg-white border border-yellow-200 rounded-xl p-4 shadow-sm space-y-3">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <h4 className="font-bold text-gray-900">
                            {booking.recipient?.name || booking.customerName} <span className="text-xs text-gray-500 font-normal">({booking.tableIds?.map((t) => t.tableName).join(', ')})</span>
                          </h4>
                          <p className="text-[11px] text-yellow-800 font-semibold mt-0.5">
                            Started: {formatTimeShort(booking.preparationStartedAt)} ({formatElapsed(booking.preparationStartedAt, nowMs)})
                          </p>
                        </div>
                        <span className="text-xs font-black text-gray-800">₹{(booking.totalAmount || 0).toFixed(2)}</span>
                      </div>
                      <ul className="bg-gray-50 rounded-lg p-2.5 text-xs space-y-1">
                        {booking.items?.map((item, idx) => (
                          <li key={idx} className="font-medium text-gray-800">
                            <span className="font-bold text-gray-500 mr-1.5">{item.quantity}x</span>{item.name}
                          </li>
                        ))}
                      </ul>
                      {booking.specialInstructions && (
                        <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-lg font-medium">
                          Note: {booking.specialInstructions}
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={busyBookingId === booking._id}
                        onClick={() => updateBookingStatus(booking._id, 'ready')}
                        className="w-full text-xs font-bold px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                      >
                        Mark Ready
                      </button>
                    </div>
                  ))}
                </div>

                {/* 4. READY TO SERVE */}
                <div className="space-y-3 bg-emerald-50/40 border border-emerald-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-emerald-900 flex items-center gap-2 text-base">
                      <Utensils className="text-emerald-600" size={18} /> Ready to Serve ({readyOrders.length})
                    </h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">Pickup / Table</span>
                  </div>
                  {readyOrders.length === 0 ? (
                    <p className="text-xs text-emerald-700/70 italic py-4 text-center">No orders waiting to be served.</p>
                  ) : readyOrders.map((booking) => (
                    <div key={booking._id} className="bg-white border border-emerald-200 rounded-xl p-4 shadow-sm space-y-3">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <h4 className="font-bold text-gray-900">
                            {booking.recipient?.name || booking.customerName} <span className="text-xs text-gray-500 font-normal">({booking.tableIds?.map((t) => t.tableName).join(', ')})</span>
                          </h4>
                          <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                            Ready at: {formatTimeShort(booking.readyAt)} ({formatElapsed(booking.readyAt, nowMs)})
                          </p>
                        </div>
                        <span className="text-xs font-black text-gray-800">₹{(booking.totalAmount || 0).toFixed(2)}</span>
                      </div>
                      <ul className="bg-gray-50 rounded-lg p-2.5 text-xs space-y-1">
                        {booking.items?.map((item, idx) => (
                          <li key={idx} className="font-medium text-gray-800">
                            <span className="font-bold text-gray-500 mr-1.5">{item.quantity}x</span>{item.name}
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        disabled={busyBookingId === booking._id}
                        onClick={() => updateBookingStatus(booking._id, 'served')}
                        className="w-full text-xs font-bold px-3 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50"
                      >
                        Mark Served
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 5. SERVED ORDERS (PAYMENT & COMPLETION) */}
            {servedOrders.length > 0 && (
              <div className="pt-4 border-t border-gray-100 space-y-3">
                <h3 className="font-black text-gray-800 flex items-center gap-2 text-base">
                  <CheckCircle className="text-green-600" size={18} /> Served — Balance Settlement &amp; Completion ({servedOrders.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {servedOrders.map((booking) => {
                    const remaining = Number(
                      booking.remainingAmount ?? Math.max(0, (booking.totalAmount || 0) - (booking.advanceAmount || 0))
                    );
                    const isSettled = booking.paymentStatus === 'paid' || remaining <= 0;
                    return (
                      <div key={booking._id} className="bg-white border border-green-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <h4 className="font-bold text-gray-900">
                              {booking.recipient?.name || booking.customerName} • {booking.tableIds?.map((t) => t.tableName).join(', ')}
                            </h4>
                            <p className="text-[11px] text-gray-500">
                              Served: {formatTimeShort(booking.servedAt)} • Ref: {booking._id}
                            </p>
                          </div>
                          <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                            isSettled ? 'bg-green-50 text-green-700 border-green-200' : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}>
                            {isSettled ? 'Paid ✓' : `Due: ₹${remaining.toFixed(2)}`}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {!isSettled && (
                            <button
                              type="button"
                              disabled={busyBookingId === booking._id}
                              onClick={() => confirmCounterPayment(booking._id, true)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 bg-slate-900 text-white rounded-lg hover:bg-primary transition-colors disabled:opacity-50"
                            >
                              <CreditCard size={14} /> Confirm Counter Payment &amp; Complete
                            </button>
                          )}
                          {isSettled && (
                            <button
                              type="button"
                              disabled={busyBookingId === booking._id}
                              onClick={() => updateBookingStatus(booking._id, 'completed')}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
                            >
                              <CheckCircle size={14} /> Complete Reservation
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── RESERVATIONS & PAYMENTS TAB ── */}
      {activeTab === 'reservations' && (
        <div className="glass-card p-6 rounded-2xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                <CalendarCheck className="text-primary" size={22} /> All Reservations, Balances &amp; History ({bookings.length})
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                View table-only and pre-order reservations, settle counter payments after service, and track completed or cancelled bookings.
              </p>
            </div>
            <div className="text-xs font-bold text-gray-500 flex gap-3">
              <span>Completed: {completedOrders.length}</span>
              <span>Cancelled: {cancelledOrders.length}</span>
            </div>
          </div>

          {statusMsg && (
            <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-2.5 rounded-xl text-sm font-semibold">{statusMsg}</div>
          )}
          {statusError && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 rounded-xl text-sm font-semibold">{statusError}</div>
          )}

          {bookings.length === 0 ? (
            <p className="text-center text-gray-400 py-8">No reservations yet.</p>
          ) : (
            <div className="space-y-3">
              {bookings.map((booking) => {
                const remaining = Number(
                  booking.remainingAmount ?? Math.max(0, (booking.totalAmount || 0) - (booking.advanceAmount || 0))
                );
                const isSettled = booking.paymentStatus === 'paid' || remaining <= 0;
                return (
                  <div key={booking._id} className="border border-gray-200 rounded-xl p-4 bg-white space-y-2">
                    <div className="flex flex-wrap justify-between items-start gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-gray-900">{booking.recipient?.name || booking.customerName}</span>
                          <span className="text-xs text-gray-500">({booking.numberOfPeople} Guests)</span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 uppercase">
                            {booking.status}
                          </span>
                          {booking.bookingFor === 'guest' && (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">Guest</span>
                          )}
                        </div>
                        <p className="text-xs text-gray-600 mt-0.5">
                          {booking.tableIds?.map((t) => t.tableName).join(', ') || 'Table N/A'} • {formatDateTimeShort(booking.reservationStart || booking.bookingTime)}
                        </p>
                        {booking.specialInstructions && (
                          <p className="text-xs text-amber-800 mt-1">Special Note: {booking.specialInstructions}</p>
                        )}
                      </div>
                      <div className="text-right text-xs space-y-0.5">
                        <div className="font-black text-gray-900">Total: ₹{(booking.totalAmount || 0).toFixed(2)}</div>
                        <div className="text-orange-600 font-semibold">Advance: ₹{(booking.advanceAmount || 0).toFixed(2)}</div>
                        <div className={isSettled ? 'text-green-700 font-bold' : 'text-red-600 font-bold'}>
                          {isSettled ? 'Balance Settled ✓' : `Remaining: ₹${remaining.toFixed(2)}`}
                        </div>
                      </div>
                    </div>

                    {booking.status !== 'cancelled' && booking.status !== 'completed' && (
                      <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
                        {booking.status === 'served' && !isSettled && (
                          <button
                            type="button"
                            disabled={busyBookingId === booking._id}
                            onClick={() => confirmCounterPayment(booking._id, true)}
                            className="text-xs font-bold px-3 py-1.5 bg-slate-900 text-white rounded-lg hover:bg-primary transition-colors disabled:opacity-50"
                          >
                            Confirm Counter Payment &amp; Complete
                          </button>
                        )}
                        {booking.status === 'served' && isSettled && (
                          <button
                            type="button"
                            disabled={busyBookingId === booking._id}
                            onClick={() => updateBookingStatus(booking._id, 'completed')}
                            className="text-xs font-bold px-3 py-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
                          >
                            Complete Reservation
                          </button>
                        )}
                        {booking.status === 'confirmed' && booking.items?.length === 0 && (
                          <button
                            type="button"
                            disabled={busyBookingId === booking._id}
                            onClick={() => updateBookingStatus(booking._id, 'served')}
                            className="text-xs font-bold px-3 py-1.5 bg-green-100 text-green-800 rounded-lg hover:bg-green-200 transition-colors disabled:opacity-50"
                          >
                            Mark Seated / Served
                          </button>
                        )}
                        {booking.status !== 'served' && (
                          <button
                            type="button"
                            disabled={busyBookingId === booking._id}
                            onClick={() => updateBookingStatus(booking._id, 'cancelled')}
                            className="text-xs font-bold px-3 py-1.5 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── TABLES TAB ── */}
      {activeTab === 'tables' && (
        <div className="space-y-6">
          <div className="glass-card p-6 rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-emerald-100 rounded-xl"><Grid className="text-emerald-600" size={22} /></div>
                <div>
                  <h2 className="text-xl font-bold">Live Table Management</h2>
                  <p className="text-gray-500 text-sm">Manage chair capacity and operational statuses (`AVAILABLE`, `RESERVED`, `OCCUPIED`, `CLEANING`, `UNAVAILABLE`) without disrupting future bookings.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fetchAll()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-colors"
              >
                <RefreshCw size={14} /> Refresh Tables
              </button>
            </div>

            {statusMsg && (
              <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-2.5 rounded-xl text-sm font-semibold mb-4">{statusMsg}</div>
            )}
            {statusError && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 rounded-xl text-sm font-semibold mb-4">{statusError}</div>
            )}

            {tables.length === 0 ? (
              <div className="text-center py-10 text-gray-400 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
                <Grid size={40} className="mx-auto mb-3 opacity-30" />
                <p className="font-semibold">No tables found.</p>
                <p className="text-sm mt-1">Go to Kitchen &amp; Overview and increase Total Tables first.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {tables.map((table) => {
                  const opStatus = table.operationalStatus || (table.isAvailable ? 'available' : 'occupied');
                  const statusMeta = TABLE_STATUS_META[opStatus] || TABLE_STATUS_META.available;
                  return (
                    <div key={table._id} className="p-4 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="font-black text-gray-800 text-lg">{table.tableName}</div>
                          <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${statusMeta.cls}`}>
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs text-gray-500 mb-3">
                          <span className="font-bold uppercase tracking-wider">{table.seats} Chairs</span>
                          <div className="flex items-center gap-2 bg-gray-50 rounded-lg p-1 border border-gray-100">
                            <button
                              type="button"
                              onClick={() => updateIndividualTable(table._id, -1)}
                              className="w-6 h-6 rounded bg-white border border-gray-200 flex items-center justify-center font-bold text-gray-600 hover:text-red-500"
                            >−</button>
                            <span className="font-black w-4 text-center text-gray-800">{table.seats}</span>
                            <button
                              type="button"
                              onClick={() => updateIndividualTable(table._id, 1)}
                              className="w-6 h-6 rounded bg-white border border-gray-200 flex items-center justify-center font-bold text-gray-600 hover:text-emerald-500"
                            >+</button>
                          </div>
                        </div>

                        {table.activeBooking ? (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs space-y-0.5 mb-2">
                            <p className="font-bold text-gray-900">
                              {table.activeBooking.customerName} ({table.activeBooking.numberOfPeople}p)
                            </p>
                            <p className="text-gray-600">
                              Time: {formatTimeShort(table.activeBooking.reservationStart || table.activeBooking.bookingTime)}
                            </p>
                            <p className="text-orange-700 font-semibold capitalize">
                              Prep: {table.activeBooking.kitchenStatus || table.activeBooking.status}
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 italic mb-2">No active immediate reservation</p>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-gray-100">
                        {opStatus !== 'occupied' && opStatus !== 'unavailable' && (
                          <button
                            type="button"
                            disabled={tableBusyId === table._id}
                            onClick={() => updateTableOperationalStatus(table._id, 'occupied')}
                            className="text-[11px] font-bold px-2 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Mark Occupied
                          </button>
                        )}
                        {opStatus === 'occupied' && (
                          <button
                            type="button"
                            disabled={tableBusyId === table._id}
                            onClick={() => updateTableOperationalStatus(table._id, 'cleaning')}
                            className="text-[11px] font-bold px-2 py-1.5 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100 disabled:opacity-50"
                          >
                            Mark Cleaning
                          </button>
                        )}
                        {opStatus !== 'available' && (
                          <button
                            type="button"
                            disabled={tableBusyId === table._id}
                            onClick={() => updateTableOperationalStatus(table._id, 'available')}
                            className="text-[11px] font-bold px-2 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            Mark Available
                          </button>
                        )}
                        {opStatus !== 'unavailable' && (
                          <button
                            type="button"
                            disabled={tableBusyId === table._id}
                            onClick={() => updateTableOperationalStatus(table._id, 'unavailable')}
                            className="text-[11px] font-bold px-2 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 disabled:opacity-50"
                          >
                            Set Unavailable
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await fetch(`${API}/api/restaurants/mine/tables/${table._id}/qr`, {
                              credentials: 'include',
                            });
                            const data = await res.json();
                            if (res.ok) setTableQrModal(data);
                            else setStatusError(data.error || 'Could not generate table QR.');
                          } catch {
                            setStatusError('Could not generate table QR.');
                          }
                        }}
                        className="text-[11px] font-bold px-2 py-2 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                      >
                        Show Table QR
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MENU TAB ── */}
      {activeTab === 'menu' && (
        <div className="space-y-6">
          <div className="glass-card p-6 rounded-2xl">
            <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
              <PlusCircle className="text-primary" size={22} /> Add Menu Item
            </h2>

            {menuMsg && (
              <div className="flex items-center gap-2 bg-green-50 text-green-700 p-3 rounded-xl mb-4 font-medium border border-green-200">
                <CheckCircle size={18} /> {menuMsg}
              </div>
            )}
            {menuError && (
              <div className="flex items-center gap-2 bg-red-50 text-red-700 p-3 rounded-xl mb-4 font-medium border border-red-200">
                <AlertCircle size={18} /> {menuError}
              </div>
            )}

            <form onSubmit={handleAddItem} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Dish Name *</label>
                <input
                  required type="text" value={newItem.name}
                  onChange={e => setNewItem({ ...newItem, name: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="e.g. Chicken Tikka"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Category</label>
                <select
                  value={newItem.category}
                  onChange={e => setNewItem({ ...newItem, category: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="starter">Starter</option>
                  <option value="main">Main Course</option>
                  <option value="dessert">Dessert</option>
                  <option value="drink">Drink</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Dietary</label>
                <select
                  value={newItem.isVegetarian ? "veg" : "nonveg"}
                  onChange={e => setNewItem({ ...newItem, isVegetarian: e.target.value === "veg" })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="veg">🟢 Vegetarian</option>
                  <option value="nonveg">🔴 Non-Vegetarian</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Price (₹) *</label>
                <input
                  required type="number" step="0.01" min="0" value={newItem.price}
                  onChange={e => setNewItem({ ...newItem, price: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="0.00"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Original Price (₹)</label>
                <input
                  type="number" step="0.01" min="0" value={newItem.originalPrice}
                  onChange={e => setNewItem({ ...newItem, originalPrice: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="Blank if no discount"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Prep Time (mins)</label>
                <input
                  required type="number" min="1" value={newItem.prepTime}
                  onChange={e => setNewItem({ ...newItem, prepTime: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="20"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Quantity/Serving</label>
                <select
                  value={newItem.quantity}
                  onChange={e => setNewItem({ ...newItem, quantity: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="1 Portion">1 Portion</option>
                  <option value="2 Portions">2 Portions</option>
                  <option value="Half Portion">Half Portion</option>
                  <option value="Full Portion">Full Portion</option>
                  <option value="Serves 1">Serves 1</option>
                  <option value="Serves 2">Serves 2</option>
                  <option value="Serves 3">Serves 3</option>
                  <option value="Serves 4">Serves 4</option>
                  <option value="1 Piece">1 Piece</option>
                  <option value="2 Pieces">2 Pieces</option>
                  <option value="4 Pieces">4 Pieces</option>
                  <option value="6 Pieces">6 Pieces</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Special Description (Optional)</label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={newItem.description}
                  onChange={e => setNewItem({ ...newItem, description: e.target.value })}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                  placeholder="e.g., Boneless grilled chicken marinated in aromatic spices"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Availability</label>
                <select
                  value={newItem.isAvailable ? 'available' : 'unavailable'}
                  onChange={e => setNewItem({ ...newItem, isAvailable: e.target.value === 'available' })}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="available">Available Now</option>
                  <option value="unavailable">Hidden / Unavailable</option>
                </select>
              </div>
              <div className="md:col-span-4">
                <ImageUpload
                  key={`add-dish-${menuUploadKey}`}
                  label="Food Photo from Device (Optional)"
                  variant="food"
                  fallbackUrl={getDefaultFoodImage(newItem.category)}
                  selectedFile={newItemImageFile}
                  onSelectFile={(f) => setNewItemImageFile(f)}
                  onClearSelected={() => setNewItemImageFile(null)}
                  disabled={isAdding}
                />
              </div>
              <div className="md:col-span-4">
                <button
                  disabled={isAdding} type="submit"
                  className="w-full md:w-auto bg-primary text-white font-bold py-3 px-8 rounded-xl hover:bg-primary-dark transition-all hover:scale-105 shadow-md shadow-orange-200 flex items-center gap-2 disabled:opacity-50"
                >
                  <PlusCircle size={18} /> {isAdding ? 'Saving Dish & Photo...' : 'Add to Menu'}
                </button>
              </div>
            </form>
          </div>

          {/* Menu List */}
          <div className="glass-card p-6 rounded-2xl">
            <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
              <Utensils className="text-primary" size={22} /> Current Menu
              <span className="ml-auto text-sm font-normal text-gray-400">{menuItems.length} items</span>
            </h2>

            {menuItems.length === 0 ? (
              <div className="text-center py-12 text-gray-400">
                <Utensils size={40} className="mx-auto mb-3 opacity-30" />
                <p className="font-semibold">Your menu is empty.</p>
                <p className="text-sm mt-1">Add items above so customers can pre-order!</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
                {menuItems.map(item => (
                  <div key={item._id} className="relative flex flex-col items-center group/portal">
                    <MenuItemCard
                      imageUrl={getMenuItemImageUrl(item)}
                      fallbackUrl={getDefaultFoodImage(item.category)}
                      description={item.description || ''}
                      isVegetarian={item.isVegetarian !== undefined ? item.isVegetarian : true}
                      name={item.name}
                      price={item.price}
                      originalPrice={item.originalPrice || item.price}
                      quantity={item.quantity || "1 Portion"}
                      prepTimeInMinutes={item.prepTime || 20}
                      onAdd={() => {}}
                      className="pointer-events-none shadow-sm w-full"
                    />
                    {!item.isAvailable && (
                      <span className="absolute top-3 left-3 bg-slate-900/85 text-white text-[10px] font-bold px-2.5 py-1 rounded-full z-20">
                        Hidden from Menu
                      </span>
                    )}
                    <div className="mt-2 w-full flex gap-2">
                      <button
                        type="button"
                        onClick={() => openEditDishModal(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-3 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition-colors"
                      >
                        <Edit3 size={14} /> Edit / Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item._id)}
                        className="inline-flex items-center justify-center gap-1 text-xs font-bold py-2 px-3 rounded-xl bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 transition-colors"
                        title="Delete Item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Edit Dish Modal */}
          {editingDish && (
            <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-xl rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-xl font-black text-gray-900">Edit Dish — {editingDish.name}</h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Update details, replace the food photo, or remove only the photo without deleting the dish.
                    </p>
                  </div>
                  <button type="button" onClick={() => setEditingDish(null)} className="text-gray-400 hover:text-gray-700">
                    <X size={20} />
                  </button>
                </div>

                {editDishError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded-xl text-xs font-semibold">
                    {editDishError}
                  </div>
                )}

                <form onSubmit={handleSaveDishEdit} className="space-y-4">
                  <ImageUpload
                    key={`edit-dish-${editingDish._id}-${editDishKey}`}
                    label="Food Photo"
                    variant="food"
                    currentUrl={resolveImageUrl(editingDish.image?.url || editingDish.imageUrl || '')}
                    fallbackUrl={getDefaultFoodImage(editDishForm.category)}
                    selectedFile={editDishFile}
                    onSelectFile={(f) => setEditDishFile(f)}
                    onClearSelected={() => setEditDishFile(null)}
                    onDeleteExisting={handleDeleteDishImage}
                    loading={savingDish}
                    deleteConfirmText="Remove this food photo? The menu item will stay intact and use the default placeholder image."
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Dish Name *</label>
                      <input
                        required type="text" value={editDishForm.name}
                        onChange={(e) => setEditDishForm({ ...editDishForm, name: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Category</label>
                      <select
                        value={editDishForm.category}
                        onChange={(e) => setEditDishForm({ ...editDishForm, category: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                      >
                        <option value="starter">Starter</option>
                        <option value="main">Main Course</option>
                        <option value="dessert">Dessert</option>
                        <option value="drink">Drink</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Price (₹) *</label>
                      <input
                        required type="number" step="0.01" min="0" value={editDishForm.price}
                        onChange={(e) => setEditDishForm({ ...editDishForm, price: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Original Price (₹)</label>
                      <input
                        type="number" step="0.01" min="0" value={editDishForm.originalPrice}
                        onChange={(e) => setEditDishForm({ ...editDishForm, originalPrice: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Prep Time (mins)</label>
                      <input
                        required type="number" min="1" value={editDishForm.prepTime}
                        onChange={(e) => setEditDishForm({ ...editDishForm, prepTime: e.target.value })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Availability</label>
                      <select
                        value={editDishForm.isAvailable ? 'available' : 'unavailable'}
                        onChange={(e) => setEditDishForm({ ...editDishForm, isAvailable: e.target.value === 'available' })}
                        className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm bg-white"
                      >
                        <option value="available">Available</option>
                        <option value="unavailable">Unavailable / Hidden</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description</label>
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={editDishForm.description}
                      onChange={(e) => setEditDishForm({ ...editDishForm, description: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm resize-none"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={savingDish}
                      onClick={() => setEditingDish(null)}
                      className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-sm hover:bg-gray-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingDish}
                      className="px-5 py-2 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-dark disabled:opacity-50"
                    >
                      {savingDish ? 'Saving...' : 'Save Dish Changes'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── WHATSAPP TAB ── */}
      {activeTab === 'whatsapp' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Connection Status */}
          <div className="glass-card p-6 rounded-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <MessageCircle className="text-green-600" size={22} /> WhatsApp Connection
              </h2>
              {/* Status pill */}
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                waStatus === 'ready'
                  ? 'bg-green-100 text-green-700 border border-green-200'
                  : waStatus === 'authenticated'
                  ? 'bg-blue-100 text-blue-700 border border-blue-200'
                  : waStatus === 'qr'
                  ? 'bg-yellow-100 text-yellow-700 border border-yellow-200'
                  : waStatus === 'admin-managed'
                  ? 'bg-gray-100 text-gray-600 border border-gray-200'
                  : 'bg-gray-100 text-gray-500 border border-gray-200'
              }`}>
                <span className={`w-2 h-2 rounded-full ${
                  waStatus === 'ready' ? 'bg-green-500 animate-pulse' :
                  waStatus === 'authenticated' ? 'bg-blue-500 animate-pulse' :
                  waStatus === 'qr' ? 'bg-yellow-500 animate-pulse' :
                  'bg-gray-400'
                }`} />
                {waStatus === 'ready' ? 'Connected' :
                 waStatus === 'authenticated' ? 'Authenticating' :
                 waStatus === 'qr' ? 'Scan QR Code' :
                 waStatus === 'admin-managed' ? 'Admin managed' :
                 'Disconnected'}
              </span>
            </div>

            {waStatus === 'admin-managed' ? (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-6 text-center">
                <p className="font-bold text-gray-700">WhatsApp session is centrally managed</p>
                <p className="text-sm text-gray-500 mt-1">An administrator or the configured WhatsApp manager controls the shared session.</p>
              </div>
            ) : waStatus === 'ready' ? (
              <div className="bg-green-50 border border-green-200 rounded-2xl p-6 text-center">
                <CheckCircle size={48} className="text-green-500 mx-auto mb-3" />
                <p className="font-bold text-green-800 text-lg">Connected!</p>
                <p className="text-sm text-green-600 mt-1">WhatsApp is linked and ready to send messages.</p>
              </div>
            ) : waStatus === 'authenticated' ? (
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-6 text-center">
                <CheckCircle size={48} className="text-blue-500 mx-auto mb-3" />
                <p className="font-bold text-blue-800">Authenticated</p>
                <p className="text-sm text-blue-600">Session restored, connecting...</p>
              </div>
            ) : waStatus === 'qr' && waQr ? (
              <div className="text-center">
                <p className="text-sm text-gray-600 mb-4 font-medium">Scan this QR code with WhatsApp on your phone:</p>
                <div className="bg-white p-4 rounded-2xl border-2 border-green-200 inline-block shadow-lg">
                  <img src={waQr} alt="WhatsApp QR" className="w-64 h-64" />
                </div>
                <p className="text-xs text-gray-400 mt-3">WhatsApp → Settings → Linked Devices → Link a Device</p>
                <button
                  onClick={handleRestartWhatsApp}
                  className="mt-4 px-4 py-2 text-xs font-semibold text-green-700 bg-green-50 hover:bg-green-100 border border-green-200 rounded-xl transition-colors"
                >
                  Refresh QR Code
                </button>
              </div>
            ) : (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-6 text-center">
                <MessageCircle size={48} className="text-gray-300 mx-auto mb-3" />
                <p className="font-bold text-gray-500">Disconnected</p>
                <p className="text-sm text-gray-400 mt-1">Waiting for WhatsApp to initialize... QR code will appear here.</p>
                <div className="w-8 h-8 border-3 border-green-500 border-t-transparent rounded-full animate-spin mx-auto mt-4"></div>
                <button
                  onClick={handleRestartWhatsApp}
                  className="mt-4 px-4 py-2 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-100 border border-gray-200 rounded-xl transition-colors"
                >
                  Retry Connection
                </button>
              </div>
            )}
          </div>

          {/* Quick Reply */}
          <div className="glass-card p-6 rounded-2xl space-y-5">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Send className="text-primary" size={22} /> Quick Reply to Customer
            </h2>

            {/* Select booking */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Select Customer</label>
              {bookings.filter(b => !['served','cancelled'].includes(b.status)).length === 0 ? (
                <p className="text-sm text-gray-400 p-3 bg-gray-50 rounded-xl">No active bookings to message.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {bookings.filter(b => !['served','cancelled'].includes(b.status)).map(b => (
                    <button
                      key={b._id}
                      onClick={() => setSelectedBooking(b)}
                      className={`w-full text-left p-3 rounded-xl border transition-all text-sm ${
                        selectedBooking?._id === b._id
                          ? 'border-primary bg-orange-50 shadow-sm'
                          : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-bold">{b.customerName}</span>
                        <span className="text-xs text-gray-400 uppercase font-bold">{b.status}</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {b.customerPhone && `📱 ${b.customerPhone}`}
                        {b.customerEmail && ` · 📧 ${b.customerEmail}`}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quick templates */}
            {selectedBooking && (
              <>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Quick Templates</label>
                  <div className="flex flex-wrap gap-2">
                    {['Your table is ready! 🍽️', 'Food is being prepared 👨‍🍳', 'Your order is served! 🎉', 'Your table is waiting for you!'].map(t => (
                      <button key={t} onClick={() => setQuickMsg(t)}
                        className="text-xs px-3 py-1.5 bg-gray-100 hover:bg-orange-100 hover:text-primary rounded-full font-medium transition-colors"
                      >{t}</button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Message</label>
                  <textarea
                    value={quickMsg}
                    onChange={e => setQuickMsg(e.target.value)}
                    rows={3}
                    className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                    placeholder="Type your message..."
                  />
                </div>

                {/* Channel checkboxes */}
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={qrSendViaWa} onChange={() => setQrSendViaWa(!qrSendViaWa)} className="w-4 h-4 accent-green-600" />
                    <MessageCircle size={16} className="text-green-600" />
                    <span className="text-sm font-medium">WhatsApp</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={qrSendViaEmail} onChange={() => setQrSendViaEmail(!qrSendViaEmail)} className="w-4 h-4 accent-blue-600" />
                    <Mail size={16} className="text-blue-600" />
                    <span className="text-sm font-medium">Email</span>
                  </label>
                </div>

                {msgResult && <p className="text-sm font-medium">{msgResult}</p>}

                <button
                  onClick={handleSendQuickReply}
                  disabled={sendingMsg || (!qrSendViaWa && !qrSendViaEmail) || !quickMsg.trim()}
                  className="w-full flex items-center justify-center gap-2 bg-green-600 text-white font-bold py-3 rounded-xl hover:bg-green-700 transition-all hover:scale-[1.02] disabled:opacity-50"
                >
                  <Send size={18} /> {sendingMsg ? 'Sending...' : 'Send Message'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── SETTINGS TAB ── */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* Restaurant Appearance (Cover Image & Logo Management) */}
          <div className="glass-card p-6 rounded-2xl space-y-6 lg:col-span-2">
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                <Camera className="text-primary" size={22} /> Restaurant Appearance
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                Upload your restaurant cover photo and logo directly from your laptop or phone. Supported formats: JPG, JPEG, PNG, WEBP (max 5 MB).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* 1. Restaurant Cover */}
              <div className="space-y-3 bg-white p-4 rounded-2xl border border-gray-100">
                <ImageUpload
                  key={`rest-cover-${coverKey}`}
                  label="1. Restaurant Cover Image"
                  variant="cover"
                  currentUrl={resolveImageUrl(restaurant?.coverImage?.url || restaurant?.imageUrl || '')}
                  selectedFile={coverFile}
                  onSelectFile={(f) => { setCoverError(''); setCoverFile(f); }}
                  onClearSelected={() => setCoverFile(null)}
                  onDeleteExisting={handleDeleteCover}
                  loading={coverBusy}
                  error={coverError}
                  deleteConfirmText="Remove your restaurant cover photo? ZeroWait will display the default restaurant cover image afterward."
                />
                {coverMsg && <p className="text-xs font-bold text-green-700">{coverMsg}</p>}
                {coverFile && (
                  <button
                    type="button"
                    disabled={coverBusy}
                    onClick={handleUploadCover}
                    className="w-full py-2.5 px-4 rounded-xl bg-primary text-white font-bold text-xs hover:bg-primary-dark transition-colors disabled:opacity-50"
                  >
                    {coverBusy ? 'Uploading Cover...' : 'Save Cover Image'}
                  </button>
                )}
              </div>

              {/* 2. Restaurant Logo */}
              <div className="space-y-3 bg-white p-4 rounded-2xl border border-gray-100">
                <ImageUpload
                  key={`rest-logo-${logoKey}`}
                  label="2. Restaurant Logo"
                  variant="logo"
                  currentUrl={resolveImageUrl(restaurant?.logo?.url || '')}
                  selectedFile={logoFile}
                  onSelectFile={(f) => { setLogoError(''); setLogoFile(f); }}
                  onClearSelected={() => setLogoFile(null)}
                  onDeleteExisting={handleDeleteLogo}
                  loading={logoBusy}
                  error={logoError}
                  deleteConfirmText="Remove your restaurant logo? A default restaurant icon will appear on your pages afterward."
                />
                {logoMsg && <p className="text-xs font-bold text-green-700">{logoMsg}</p>}
                {logoFile && (
                  <button
                    type="button"
                    disabled={logoBusy}
                    onClick={handleUploadLogo}
                    className="w-full py-2.5 px-4 rounded-xl bg-primary text-white font-bold text-xs hover:bg-primary-dark transition-colors disabled:opacity-50"
                  >
                    {logoBusy ? 'Uploading Logo...' : 'Save Restaurant Logo'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Profile Details */}
          <div className="glass-card p-6 rounded-2xl space-y-5">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Store className="text-primary" size={22} /> 3. Restaurant Details
            </h2>

            {profileMsg && (
              <div className={`p-3 rounded-xl text-sm font-medium border ${profileMsg.startsWith('✅') ? 'bg-green-50 text-green-700 border-green-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                {profileMsg}
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="space-y-4">
              {[
                { label: 'Restaurant Name', key: 'name', type: 'text', placeholder: 'Mehfil Restaurant', icon: null },
                { label: 'Cuisine Type', key: 'cuisineType', type: 'text', placeholder: 'Indian, Chinese…', icon: null },
                { label: 'Phone Number', key: 'phone', type: 'tel', placeholder: '+91 98765 43210', icon: <Phone size={16} className="text-gray-400" /> },
                { label: 'Address', key: 'address', type: 'text', placeholder: '123 MG Road, Hyderabad', icon: <MapPin size={16} className="text-gray-400" /> },
              ].map(field => (
                <div key={field.key}>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">{field.label}</label>
                  <div className="relative">
                    {field.icon && <span className="absolute left-3 top-1/2 -translate-y-1/2">{field.icon}</span>}
                    <input
                      type={field.type}
                      value={profile[field.key]}
                      onChange={e => setProfile({ ...profile, [field.key]: e.target.value })}
                      className={`w-full border border-gray-200 rounded-xl py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary ${field.icon ? 'pl-9 pr-4' : 'px-4'}`}
                      placeholder={field.placeholder}
                    />
                  </div>
                </div>
              ))}

              {/* Opening Hours Dropdowns */}
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Opening Hours</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <select
                    value={parseOpeningHours(profile.openingHours).startDay}
                    onChange={(e) => handleOpeningHoursChange('startDay', e.target.value)}
                    className="border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                  >
                    {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <select
                    value={parseOpeningHours(profile.openingHours).endDay}
                    onChange={(e) => handleOpeningHoursChange('endDay', e.target.value)}
                    className="border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                  >
                    {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <select
                    value={parseOpeningHours(profile.openingHours).startTime}
                    onChange={(e) => handleOpeningHoursChange('startTime', e.target.value)}
                    className="border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                  >
                    {Array.from({length: 48}).map((_, i) => {
                      const hr24 = Math.floor(i / 2);
                      const hr = hr24 % 12 || 12;
                      const ampm = hr24 < 12 ? 'AM' : 'PM';
                      const min = i % 2 === 0 ? '00' : '30';
                      const val = `${hr.toString().padStart(2, '0')}:${min} ${ampm}`;
                      return <option key={val} value={val}>{val}</option>;
                    })}
                  </select>
                  <select
                    value={parseOpeningHours(profile.openingHours).endTime}
                    onChange={(e) => handleOpeningHoursChange('endTime', e.target.value)}
                    className="border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                  >
                    {Array.from({length: 48}).map((_, i) => {
                      const hr24 = Math.floor(i / 2);
                      const hr = hr24 % 12 || 12;
                      const ampm = hr24 < 12 ? 'AM' : 'PM';
                      const min = i % 2 === 0 ? '00' : '30';
                      const val = `${hr.toString().padStart(2, '0')}:${min} ${ampm}`;
                      return <option key={val} value={val}>{val}</option>;
                    })}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Description</label>
                <textarea
                  value={profile.description}
                  onChange={e => setProfile({ ...profile, description: e.target.value })}
                  rows={3}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                  placeholder="Tell customers about your restaurant…"
                />
              </div>

              <button
                type="submit" disabled={savingProfile}
                className="w-full flex items-center justify-center gap-2 bg-primary text-white font-bold py-3 rounded-xl hover:bg-primary-dark transition-all hover:scale-[1.02] shadow-md shadow-orange-200 disabled:opacity-50"
              >
                <Save size={18} /> {savingProfile ? 'Saving…' : 'Save Profile'}
              </button>
            </form>
          </div>

          {/* Change Password */}
          <div className="glass-card p-6 rounded-2xl space-y-5 h-fit">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Lock className="text-primary" size={22} /> Change Password
            </h2>

            {pwMsg && (
              <div className={`p-3 rounded-xl text-sm font-medium border ${pwMsg.startsWith('✅') ? 'bg-green-50 text-green-700 border-green-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                {pwMsg}
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-4">
              {[
                { label: 'Current Password', key: 'currentPassword', show: showCurrent, setShow: setShowCurrent },
                { label: 'New Password', key: 'newPassword', show: showNew, setShow: setShowNew },
                { label: 'Confirm New Password', key: 'confirm', show: showNew, setShow: setShowNew },
              ].map(f => (
                <div key={f.key}>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">{f.label}</label>
                  <div className="relative">
                    <input
                      type={f.show ? 'text' : 'password'}
                      required
                      value={pwForm[f.key]}
                      onChange={e => setPwForm({ ...pwForm, [f.key]: e.target.value })}
                      className="w-full px-4 pr-10 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                      placeholder="••••••••"
                    />
                    <button type="button" onClick={() => f.setShow(!f.show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                      {f.show ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              ))}

              <button
                type="submit" disabled={savingPw}
                className="w-full flex items-center justify-center gap-2 bg-gray-900 text-white font-bold py-3 rounded-xl hover:bg-gray-700 transition-all hover:scale-[1.02] disabled:opacity-50"
              >
                <Lock size={18} /> {savingPw ? 'Changing…' : 'Change Password'}
              </button>
            </form>
          </div>
          {/* Notification Channels */}
          <div className="glass-card p-6 rounded-2xl space-y-5 h-fit">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <MessageCircle className="text-green-600" size={22} /> Notification Channels
            </h2>
            <p className="text-sm text-gray-500">Choose which channels to use for customer booking notifications.</p>
            
            {[{ field: 'notifyViaWhatsApp', label: 'WhatsApp Notifications', icon: <MessageCircle size={18} className="text-green-600" />, desc: 'Send booking updates via WhatsApp' },
              { field: 'notifyViaEmail', label: 'Email Notifications', icon: <Mail size={18} className="text-blue-600" />, desc: 'Send booking updates via Email' }
            ].map(ch => (
              <div key={ch.field} className="flex items-center justify-between p-4 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors">
                <div className="flex items-center gap-3">
                  {ch.icon}
                  <div>
                    <p className="font-semibold text-sm">{ch.label}</p>
                    <p className="text-xs text-gray-400">{ch.desc}</p>
                  </div>
                </div>
                <button onClick={() => toggleNotifyPref(ch.field)} className="transition-all hover:scale-110">
                  {restaurant?.[ch.field] !== false
                    ? <ToggleRight size={32} className="text-green-500" />
                    : <ToggleLeft size={32} className="text-gray-400" />}
                </button>
              </div>
            ))}
          </div>

        </div>
      )}

      {tableQrModal && (
        <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm p-6 rounded-3xl text-center space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="text-left">
                <p className="text-xs font-black uppercase tracking-widest text-blue-600">Table Check-In QR</p>
                <h2 className="text-xl font-black text-slate-900 mt-1">{tableQrModal.tableName}</h2>
              </div>
              <button type="button" onClick={() => setTableQrModal(null)} className="p-2 rounded-xl bg-slate-100 text-slate-600">
                <X size={18} />
              </button>
            </div>
            <img src={tableQrModal.qrDataUrl} alt={`${tableQrModal.tableName} check-in QR`} className="w-64 h-64 mx-auto rounded-2xl border-2 border-blue-200 p-2" />
            <p className="text-xs text-slate-500 leading-relaxed">
              Place this QR at the assigned table. Customers must also present their signed booking pass.
            </p>
          </div>
        </div>
      )}

    </div>
  );
}
